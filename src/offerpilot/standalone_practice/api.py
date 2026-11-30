from __future__ import annotations

from typing import Annotated, Literal

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictInt, StrictStr, TypeAdapter, ValidationError
from sqlalchemy.orm import Session, sessionmaker
from starlette.concurrency import run_in_threadpool

from offerpilot.standalone_practice.lesson import V1
from offerpilot.standalone_practice.repository import (
    Choose,
    Command,
    PracticeConflict,
    PracticeRepository,
    Retest,
    ReviewLesson,
    SaveAnswer,
    Start,
    Transfer,
)

_PATH = "/api/standalone-practice/idempotency-retry"
# Each authenticated app already resolves a single isolated workspace DB.
# Never accept an owner, source, lesson version or rubric from the client.
_OWNER = "workspace"
_NO_STORE = {"Cache-Control": "no-store"}
_AttemptId = Annotated[StrictInt, Field(ge=1, le=2**53 - 1)]
_Revision = Annotated[StrictInt, Field(ge=0, le=3)]


class _Request(BaseModel):
    model_config = ConfigDict(extra="forbid")
    idempotency_key: StrictStr = Field(pattern=r"^[A-Za-z0-9_-]{16,128}$")


class _Start(_Request):
    action: Literal["start"]


class _Current(_Request):
    attempt_id: _AttemptId
    expected_revision: _Revision


class _Retest(_Current):
    action: Literal["retest"]


class _Transfer(_Current):
    action: Literal["transfer"]


class _ReviewLesson(_Current):
    action: Literal["review_lesson"]


class _SaveAnswer(_Current):
    action: Literal["save_answer"]
    answer: StrictStr = Field(min_length=1, max_length=8_000)


class _Choose(_Current):
    action: Literal["choose"]
    choice_id: StrictStr = Field(min_length=1, max_length=64)


_Write = _Start | _Retest | _Transfer | _ReviewLesson | _SaveAnswer | _Choose
_PAYLOAD: TypeAdapter[_Write] = TypeAdapter(Annotated[_Write, Field(discriminator="action")])


def register_standalone_practice_routes(
    app: FastAPI, factory: sessionmaker[Session],
) -> None:
    """UI-only routes; callers are authenticated by the ordinary app guard."""
    repository = PracticeRepository(factory)

    @app.get(_PATH)
    def get_practice(request: Request) -> JSONResponse:
        denied = _origin_denial(request)
        if denied is not None:
            return denied
        return _respond({
            "lesson": {"id": V1.id, "version": V1.version, "source_ref": V1.source_ref},
            **repository.read_snapshot(_OWNER),
        })

    @app.post(_PATH)
    async def write_practice(request: Request) -> JSONResponse:
        denied = _origin_denial(request)
        if denied is not None:
            return denied
        media_type = request.headers.get("content-type", "").partition(";")[0].strip().lower()
        if media_type != "application/json":
            return _error(422, "standalone_practice_invalid")
        raw = bytearray()
        async for chunk in request.stream():
            # Accommodate the bounded UTF-8 answer even with escaped JSON.
            if len(raw) + len(chunk) > 50_000:
                return _error(422, "standalone_practice_invalid")
            raw.extend(chunk)
        try:
            payload = _PAYLOAD.validate_json(raw)
        except ValidationError:
            return _error(422, "standalone_practice_invalid")

        def save() -> JSONResponse:
            try:
                result = repository.execute(
                    _OWNER, key=payload.idempotency_key, command=_to_command(payload),
                )
            except PracticeConflict:
                return _error(409, "standalone_practice_conflict")
            except ValueError:
                return _error(422, "standalone_practice_invalid")
            return _respond({
                "attempt": result.attempt, "replayed": result.replayed,
                "is_current": result.is_current,
            })

        return await run_in_threadpool(save)


def _to_command(payload: _Write) -> Command:
    if isinstance(payload, _Start):
        return Start()
    target = (payload.attempt_id, payload.expected_revision)
    if isinstance(payload, _Retest):
        return Retest(*target)
    if isinstance(payload, _Transfer):
        return Transfer(*target)
    if isinstance(payload, _ReviewLesson):
        return ReviewLesson(*target)
    if isinstance(payload, _SaveAnswer):
        return SaveAnswer(*target, payload.answer)
    return Choose(*target, payload.choice_id)


def _origin_denial(request: Request) -> JSONResponse | None:
    origins = request.headers.getlist("origin")
    expected = f"{request.url.scheme}://{request.url.netloc}"
    if (origins and origins != [expected]) or request.headers.get("sec-fetch-site") == "cross-site":
        return _error(403, "standalone_practice_origin_denied")
    return None


def _respond(value: object, *, status: int = 200) -> JSONResponse:
    return JSONResponse(value, status_code=status, headers=_NO_STORE)


def _error(status: int, code: str) -> JSONResponse:
    return _respond({"error_code": code}, status=status)
