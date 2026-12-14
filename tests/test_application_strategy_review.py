"""Local strategy review reads bounded evidence, never application status as a submission."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import event, text

from offerpilot.api import create_app
from offerpilot.application_strategy.review import read_review
from offerpilot.config import Config, save_config
from offerpilot.models import Application, ApplicationEvent, InterviewNote
from offerpilot.repositories.application_outcomes import (
    ApplicationOutcomesRepository,
    OutcomeCreate,
    SubmissionSnapshotCreate,
)
from tests.test_application_outcomes_repository import _fixture

NOW = datetime(2026, 12, 11, 18, 30, tzinfo=timezone(timedelta(hours=8)))
URL = "/api/application-strategy/review"


def test_distinct_archives_with_exact_time_bounds_and_separate_results(tmp_path: Path) -> None:
    factory, app, resume, jd, _ = _fixture(tmp_path)
    repo = ApplicationOutcomesRepository(factory)

    def submit(days: int) -> int:
        return repo.create_snapshot(
            SubmissionSnapshotCreate(
                app.id,
                resume.id,
                jd.id,
                None,
                NOW - timedelta(days=days),
                "不要传出投递备注",
                "ui",
                uuid4().hex,
            )
        ).value.id

    def record(snapshot: int, days: int, result: str) -> int:
        return repo.create_outcome(
            OutcomeCreate(
                app.id,
                snapshot,
                None,
                "screening",
                result,
                "反馈原文不能传出",
                "个人复盘",
                "下次行动",
                ("communication", "technical_depth"),
                NOW - timedelta(days=days),
                "ui",
                uuid4().hex,
            )
        ).value.id

    recent = submit(1)
    edge = submit(30)
    earlier = submit(38)
    unobserved = submit(95)
    submit(-1)
    current_result = record(recent, 0, "advanced")
    prior = record(earlier, 29, "no_response")
    another = record(earlier, 4, "rejected")
    record(earlier, 32, "advanced")
    record(recent, 2, "rejected")  # Before this actual submission.
    record(recent, -1, "rejected")
    sql: list[str] = []
    with factory() as session:
        engine = session.get_bind()

    @event.listens_for(engine, "before_cursor_execute")
    def capture(conn, cursor, statement, params, context, many):  # type: ignore[no-untyped-def]
        sql.append(statement)

    data = read_review(factory, "30d", now=NOW)
    assert sum(stmt.lstrip().upper().startswith("SELECT") for stmt in sql) == 2
    assert not any("resume_snapshot_json" in stmt or "jd_snapshot" in stmt for stmt in sql)
    assert data.as_of == "2026-12-11T10:30:00Z"
    assert data.since == "2026-11-11T10:30:00Z"
    assert [a.id for a in data.archives] == [recent, edge, earlier]
    assert [a.in_period for a in data.archives] == [True, True, False]
    assert data.archives[1].outcomes == []
    assert [r.id for a in data.archives for r in a.outcomes] == [current_result, another, prior]
    assert data.archives[2].outcomes[1].result == "no_response"
    assert "不能传出" not in str(data)
    assert [a.id for a in read_review(factory, "90d", now=NOW).archives] == [recent, edge, earlier]
    assert [a.id for a in read_review(factory, "all", now=NOW).archives] == [
        recent,
        edge,
        earlier,
        unobserved,
    ]


def test_completed_interviews_are_distinct_and_only_use_owned_notes(tmp_path: Path) -> None:
    factory, app, *_ = _fixture(tmp_path)
    with factory() as session:
        other = Application(company_name="另一个", position_name="另一岗位")
        session.add(other)
        session.flush()
        for index, status in enumerate(
            ["done", "completed", "done", "cancelled", "todo", "done", "done"]
        ):
            appointment = ApplicationEvent(
                application_id=app.id,
                event_type="written_test" if index == 5 else "interview",
                round=index + 1,
                scheduled_at=NOW.astimezone(timezone.utc).replace(tzinfo=None)
                + timedelta(days=1 if index == 6 else -1),
                status=status,
                notes="内部备注",
            )
            session.add(appointment)
            session.flush()
            if index in (0, 1):
                session.add(
                    InterviewNote(
                        company="仅限原始记录",
                        position="仅限原始记录",
                        application_event_id=appointment.id,
                        application_id=other.id if index else app.id,
                        questions="面试问题",
                        self_reflection="私人笔记",
                    )
                )
        session.commit()
    data = read_review(factory, "30d", now=NOW)
    assert not data.archives
    assert [(item.round, item.has_note) for item in data.interviews] == [
        (3, False),
        (2, False),
        (1, True),
    ]
    assert "私人" not in str(data) and "内部备注" not in str(data)
    with factory() as session:
        session.execute(
            text("UPDATE applications SET deleted_at = CURRENT_TIMESTAMP WHERE id=:id"),
            {"id": app.id},
        )
        session.commit()
    assert not read_review(factory, "all", now=NOW).interviews


def test_api_keeps_only_allowed_metadata_and_respects_ownership(tmp_path: Path) -> None:
    factory, app, resume, jd, _ = _fixture(tmp_path)
    repo = ApplicationOutcomesRepository(factory)
    when = datetime(2024, 1, 1, tzinfo=timezone.utc)
    snapshot = repo.create_snapshot(
        SubmissionSnapshotCreate(
            app.id,
            resume.id,
            jd.id,
            None,
            when,
            "隐藏内容",
            "ui",
            uuid4().hex,
        )
    ).value
    result = repo.create_outcome(
        OutcomeCreate(
            app.id,
            snapshot.id,
            None,
            "interview",
            "rejected",
            "反馈原文",
            "我的看法",
            "应做的事",
            ("communication",),
            when,
            "ui",
            uuid4().hex,
        )
    ).value
    from fastapi import FastAPI
    from offerpilot.application_strategy.api import register_application_strategy_routes

    server = FastAPI()
    register_application_strategy_routes(server, factory)
    with TestClient(server) as client:
        assert client.get(URL, headers={"Origin": "https://other.invalid"}).status_code == 403
        assert client.get(URL, params={"period": "bogus"}).status_code == 422
        assert client.get(URL).json()["archives"] == []
        response = client.get(URL, params={"period": "all"})
        assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
        data = response.json()
        assert data["period"] == "all" and data["since"] is None
        archive = data["archives"][0]
        assert set(archive) == {
            "id",
            "application_id",
            "resume_id",
            "jd_version_id",
            "submitted_at",
            "in_period",
            "outcomes",
        }
        assert archive["outcomes"] == [
            {
                "id": result.id,
                "stage": "interview",
                "result": "rejected",
                "occurred_at": "2024-01-01T00:00:00Z",
                "feedback_tags": ["communication"],
                "has_external_feedback": True,
                "interview_event_id": None,
            }
        ]
        assert all(
            term not in response.text
            for term in (
                "反馈原文",
                "我的看法",
                "应做的事",
                "隐藏内容",
                "AI 应用",
                "公司",
                "筱哲",
            )
        )
        with factory() as session:
            other = Application(company_name="乙方", position_name="产品")
            session.add(other)
            session.flush()
            session.execute(
                text(
                    "UPDATE application_outcomes SET feedback_tags_json = :tags, feedback_text = '  '"
                ),
                {"tags": '["communication","communication","private",true,["nested"]]'},
            )
            session.commit()
            other_id = other.id
        changed = client.get(URL, params={"period": "all"}).json()["archives"][0]["outcomes"][0]
        assert (
            changed["feedback_tags"] == ["communication"] and not changed["has_external_feedback"]
        )
        with factory() as session:
            session.execute(
                text("UPDATE application_outcomes SET application_id=:other"), {"other": other_id}
            )
            session.commit()
        assert client.get(URL, params={"period": "all"}).json()["archives"][0]["outcomes"] == []
        with factory() as session:
            session.execute(text("UPDATE applications SET deleted_at = CURRENT_TIMESTAMP"))
            session.commit()
        assert client.get(URL, params={"period": "all"}).json()["archives"] == []


def test_review_is_on_the_authenticated_workspace_api(tmp_path: Path) -> None:
    save_config(tmp_path, Config(auth_enabled=True, auth_token="test-only"))
    with TestClient(create_app(data_dir=tmp_path)) as client:
        assert client.get(URL).status_code == 401
        result = client.get(URL, headers={"Authorization": "Bearer test-only"})
        assert result.status_code == 200 and result.json()["interviews"] == []


def test_strategy_outcome_projects_only_exact_owned_interview_event(tmp_path: Path) -> None:
    factory, app, resume, jd, _ = _fixture(tmp_path)
    repo = ApplicationOutcomesRepository(factory)
    when = datetime(2026, 11, 10, 10, tzinfo=timezone.utc)
    submitted = repo.create_snapshot(
        SubmissionSnapshotCreate(app.id, resume.id, jd.id, None, when, "", "ui", uuid4().hex)
    ).value
    with factory() as session:
        other = Application(company_name="另一个", position_name="另一岗位")
        session.add(other)
        session.flush()
        ids = []
        for kind, owner, offset in [
            ("interview", app.id, 2), ("interview", app.id, 20),
            ("written_test", app.id, 3), ("interview", other.id, 3),
        ]:
            row = ApplicationEvent(
                application_id=owner, event_type=kind, round=len(ids) + 1, status="done",
                scheduled_at=(when + timedelta(days=offset)).replace(tzinfo=None),
                notes="不能泄露的日程原文",
            )
            session.add(row)
            session.flush()
            ids.append(row.id)
        session.commit()

    def record(stage: str, result: str, days: int) -> int:
        return repo.create_outcome(
            OutcomeCreate(
                app.id, submitted.id, None, stage, result, "", "", "", (),
                when + timedelta(days=days), "ui", uuid4().hex,
            )
        ).value.id

    first, last, wrong_kind, wrong_owner, other_stage = [
        record(stage, result, days) for stage, result, days in [
            ("interview", "advanced", 3), ("interview", "rejected", 22),
            ("interview", "rejected", 7), ("interview", "rejected", 8),
            ("written_test", "rejected", 9),
        ]
    ]
    missing = record("interview", "rejected", 10)
    with factory() as session:
        for oid, eid in zip((first, last, wrong_kind, wrong_owner, other_stage), (*ids, ids[0]), strict=True):
            session.execute(
                text("UPDATE application_outcomes SET application_event_id=:eid WHERE id=:oid"),
                {"eid": eid, "oid": oid},
            )
        session.commit()
    review = read_review(factory, "90d", now=NOW)
    assert len(review.archives) == 1
    assert {row.id: row.interview_event_id for row in review.archives[0].outcomes} == {
        first: ids[0], last: ids[1], wrong_kind: None, other_stage: None, missing: None,
    }
    assert "日程原文" not in str(review)
