"""Workspace-authenticated resume tailoring. There is no model or tool write path."""
from functools import partial
from typing import Any, Callable

from fastapi import FastAPI, Query, Request
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from offerpilot.repositories.resume_tailoring import ResumeTailoringRepository
from offerpilot.resume_export import ResumeExportError
from offerpilot.resume_tailoring import ConfirmTailoring, TailoringError

_HEADERS = {"Cache-Control": "no-store"}


def _error(code: str, status: int) -> JSONResponse:
    # Never echo a submitted resume or validation error containing an excerpt.
    return JSONResponse({"error_code": code}, status_code=status, headers=_HEADERS)


def _respond(operation: Callable[[], Any], *, write: bool = False) -> JSONResponse:
    try:
        result = operation()
        status = 200
        if write:
            result, replay = result
            status = 200 if replay else 201
        return JSONResponse(result, status_code=status, headers=_HEADERS)
    except (TailoringError, ResumeExportError) as error:
        return _error(error.code, error.status)
    except Exception:
        return _error("resume_tailoring_failed", 500)


def register_resume_tailoring_routes(app: FastAPI, repository: ResumeTailoringRepository) -> None:
    @app.get("/api/resumes/{resume_id}/tailoring")
    def get_resume_tailoring(
        resume_id: int, application_id: int = Query(gt=0, le=2**53 - 1),
        jd_version_id: int = Query(gt=0, le=2**53 - 1),
    ) -> JSONResponse:
        if not 0 < resume_id < 2**53:
            return _error("resume_tailoring_invalid_request", 422)
        return _respond(partial(repository.review, resume_id, application_id, jd_version_id))

    @app.post("/api/resumes/{resume_id}/tailoring", status_code=201)
    async def confirm_resume_tailoring(resume_id: int, request: Request) -> JSONResponse:
        if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
            return _error("resume_tailoring_invalid_request", 415)
        if not 0 < resume_id < 2**53:
            return _error("resume_tailoring_invalid_request", 422)
        body = bytearray()
        async for chunk in request.stream():
            body.extend(chunk)
            if len(body) > 192 * 1024:
                return _error("resume_tailoring_invalid_request", 422)
        try:
            command = ConfirmTailoring.model_validate_json(body)
        except ValidationError:
            return _error("resume_tailoring_invalid_request", 422)
        return await run_in_threadpool(_respond, partial(repository.save, resume_id, command), write=True)
