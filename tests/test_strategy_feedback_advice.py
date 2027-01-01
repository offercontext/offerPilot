from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text

from offerpilot.ai.types import Assistant
from offerpilot.models import ApplicationEvent
from offerpilot.api import create_app
from offerpilot.config import Config, save_config
from offerpilot.application_strategy.api import register_application_strategy_routes
from offerpilot.repositories.application_outcomes import (
    ApplicationOutcomesRepository,
    OutcomeCreate,
    SubmissionSnapshotCreate,
)
from tests.test_application_outcomes_repository import _fixture


def test_exact_feedback_only_and_no_writes(tmp_path: Path) -> None:
    factory, app, resume, jd, _ = _fixture(tmp_path)
    repo = ApplicationOutcomesRepository(factory)
    when = datetime(2026, 1, 1, tzinfo=timezone.utc)
    archive = repo.create_snapshot(SubmissionSnapshotCreate(
        app.id, resume.id, jd.id, None, when, "PRIVATE_ARCHIVE", "ui", uuid4().hex
    )).value
    with factory() as session:
        events = [ApplicationEvent(application_id=app.id, event_type="interview", round=number,
                                   status="done", scheduled_at=when, notes="PRIVATE_EVENT") for number in (1, 2)]
        session.add_all(events)
        session.flush()
        ids = [event.id for event in events]
        session.commit()
    outcomes = [
        repo.create_outcome(OutcomeCreate(
            app.id, archive.id, event_id, "interview", "rejected", feedback, "PRIVATE_REFLECTION",
            "PRIVATE_NEXT_ACTION", ("system_design",), when, "ui", uuid4().hex,
        )).value for event_id, feedback in zip(ids, ("SELECTED_TIMEOUT 如何回退", "SIBLING_RECOVERY 如何确定恢复"), strict=True)
    ]
    calls: list[str] = []
    model_state = {"withdraw": False, "invalid": False}

    class Model:
        def complete(self, messages, tools, response_format=None):  # type: ignore[no-untyped-def]
            assert not tools
            assert messages[-1].role == "user"
            feedback = messages[-1].content
            assert all(marker not in str(messages) for marker in (
                "PRIVATE_ARCHIVE", "PRIVATE_REFLECTION", "PRIVATE_NEXT_ACTION", "PRIVATE_EVENT", "五年 AI 产品经验",
                "负责 AI 应用设计与交付",
            ))
            calls.append(feedback)
            if model_state["withdraw"]:
                with factory() as session:
                    session.execute(text("UPDATE applications SET deleted_at=CURRENT_TIMESTAMP WHERE id=:id"), {"id": app.id})
                    session.commit()
            if model_state["invalid"]:
                return Assistant(content='{"evidence":"fabricated","objective":"o","exercise":"e","check":"c"}')
            import json

            return Assistant(content=json.dumps({
                "evidence": feedback, "objective": "回退" if "TIMEOUT" in feedback else "恢复",
                "exercise": "one exercise", "check": "self check",
            }))

    server = FastAPI()
    register_application_strategy_routes(server, factory, model_factory=Model, scope_id=lambda: "workspace-test")
    def payload(outcome):  # type: ignore[no-untyped-def]
        return {
            "workspace_scope": "workspace-test", "archive_id": archive.id, "resume_id": resume.id, "jd_version_id": jd.id,
            "submitted_at": when.isoformat(), "occurred_at": when.isoformat(),
            "interview_event_id": outcome.application_event_id, "result": "rejected", "feedback_text": outcome.feedback_text,
            "language": "zh-CN",
        }

    def url(outcome_id: int) -> str:
        return f"/api/applications/{app.id}/outcomes/{outcome_id}/strategy/feedback-advice"

    with TestClient(server) as client:
        for outcome, objective in zip(outcomes, ("回退", "恢复"), strict=True):
            response = client.post(url(outcome.id), json=payload(outcome))
            assert response.status_code == 200
            assert response.json()["objective"] == objective
        assert calls == [outcomes[0].feedback_text, outcomes[1].feedback_text]
        assert client.post(url(outcomes[0].id), json=payload(outcomes[1])).status_code == 404
        assert client.post(url(outcomes[0].id), json={**payload(outcomes[0]), "archive_id": archive.id + 1}).status_code == 404
        assert client.post(url(outcomes[0].id), json=payload(outcomes[0]), headers={"Origin": "https://foreign.example"}).status_code == 403
        assert client.post(url(outcomes[0].id), json={**payload(outcomes[0]), "workspace_scope": "other"}).status_code == 409
        assert client.post(url(outcomes[0].id), json={**payload(outcomes[0]), "interview_event_id": ids[1]}).status_code == 404
        assert len(calls) == 2
        model_state["invalid"] = True
        assert client.post(url(outcomes[0].id), json=payload(outcomes[0])).status_code == 502
        model_state["invalid"] = False
        with factory() as session:
            assert session.execute(text("SELECT COUNT(*) FROM application_strategy_changes")).scalar() == 0
        model_state["withdraw"] = True
        assert client.post(url(outcomes[0].id), json=payload(outcomes[0])).status_code == 404
        assert len(calls) == 4
        assert client.post(url(outcomes[0].id), json=payload(outcomes[0])).status_code == 404
        assert len(calls) == 4


def test_composed_advice_route_auth_and_scope(tmp_path: Path) -> None:
    class Model:
        def complete(self, messages, tools, response_format=None):  # type: ignore[no-untyped-def]
            raise AssertionError("invalid selection must not call model")
    save_config(tmp_path, Config(auth_enabled=True, auth_token="test-only"))
    with TestClient(create_app(data_dir=tmp_path, chat_model=Model())) as client:
        headers = {"Authorization": "Bearer test-only"}
        scope = client.get("/api/applications/creation-context", headers=headers).json()["scope_id"]
        payload = {
            "workspace_scope": scope, "archive_id": 1, "resume_id": 1, "jd_version_id": 1,
            "submitted_at": "2026-01-01T00:00:00Z", "occurred_at": "2026-01-01T00:00:00Z",
            "interview_event_id": None, "result": "rejected", "feedback_text": "synthetic", "language": "en-US",
        }
        url = "/api/applications/1/outcomes/1/strategy/feedback-advice"
        assert client.post(url, json=payload).status_code == 401
        assert client.post(url, json={**payload, "workspace_scope": "other"}, headers=headers).status_code == 409
        assert client.post(url, json=payload, headers=headers).status_code == 404
