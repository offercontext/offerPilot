"""User-only application submission plans. Never echo resume data on failures."""
from functools import partial
from typing import Any, Callable

from fastapi import FastAPI, Query, Request
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from offerpilot.repositories.application_outcomes import ApplicationOutcomeError
from offerpilot.repositories.submission_plans import SubmissionPlanRepository
from offerpilot.submission_plan import ConfirmSubmission, PlanError, SelectResume

_ROOT = "/api/applications/{app_id}/submission-plan"
_HEADERS = {"Cache-Control": "no-store"}


def _fail(code: str = "submission_plan_invalid_request", status: int = 422) -> JSONResponse:
    return JSONResponse({"error_code": code}, status_code=status, headers=_HEADERS)


def _run(operation: Callable[[], Any], *, write: bool = False) -> JSONResponse:
    try:
        result = operation()
        status = 200
        if write:
            result, replayed = result
            status = 200 if replayed else 201
        return JSONResponse(result, status_code=status, headers=_HEADERS)
    except PlanError as error:
        return _fail(error.code, error.status)
    except ApplicationOutcomeError:
        return _fail("submission_plan_changed", 409)
    except Exception:
        return _fail("submission_plan_failed", 500)


def register_submission_plan_routes(app: FastAPI, repository: SubmissionPlanRepository) -> None:
    @app.get(_ROOT)
    def get_submission_plan(app_id: int, resume_id: int | None = Query(default=None, gt=0, le=2**53 - 1)) -> JSONResponse:
        if not 0 < app_id < 2**53:
            return _fail()
        return _run(partial(repository.read, app_id, resume_id))

    async def write(app_id: int, request: Request, schema: type[SelectResume] | type[ConfirmSubmission]) -> JSONResponse:
        if not 0 < app_id < 2**53:
            return _fail()
        if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
            return _fail(status=415)
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > 4096:
                return _fail()
            data.extend(chunk)
        try:
            command = schema.model_validate_json(data)
        except ValidationError:
            return _fail()
        return await run_in_threadpool(_run, partial(repository.write, app_id, command), write=True)

    @app.post(_ROOT + "/select", status_code=201)
    async def select_application_resume(app_id: int, request: Request) -> JSONResponse:
        return await write(app_id, request, SelectResume)

    @app.post(_ROOT + "/confirm", status_code=201)
    async def confirm_application_submission(app_id: int, request: Request) -> JSONResponse:
        return await write(app_id, request, ConfirmSubmission)
