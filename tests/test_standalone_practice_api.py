import sqlite3
from contextlib import closing
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from offerpilot.db import init_database
from offerpilot.standalone_practice.api import register_standalone_practice_routes

_PATH = "/api/standalone-practice/idempotency-retry"
_START = {"action": "start", "idempotency_key": "synthetic-practice-start"}


def _app(tmp_path: Path) -> FastAPI:
    app = FastAPI()
    register_standalone_practice_routes(app, init_database(tmp_path / "data.db"))
    return app


def test_practice_endpoint_reveals_only_after_each_write_and_survives_restart(tmp_path: Path):
    with TestClient(_app(tmp_path)) as client:
        empty = client.get(_PATH)
        assert empty.headers["cache-control"] == "no-store"
        assert empty.json()["attempt"] is None
        assert set(empty.json()["lesson"]) == {"id", "version", "source_ref"}
        start = client.post(_PATH, json=_START)
        assert start.status_code == 200
        first = start.json()["attempt"]
        assert first["phase"] == "prompt" and "answer" not in first and "choices" not in first
        view = {"attempt_id": first["attempt_id"], "expected_revision": 0}
        choice = {**view, "action": "choose", "choice_id": "uncertain",
                  "idempotency_key": "synthetic-practice-choice"}
        assert client.post(_PATH, json=choice).status_code == 409
        answer = "  先查看原业务结果\r\n"
        save = {**view, "action": "save_answer", "answer": answer,
                "idempotency_key": "synthetic-practice-answer"}
        # Response loss doesn't roll back a committed answer.
        assert client.post(_PATH, json=save).status_code == 200

    with TestClient(_app(tmp_path)) as client:
        got = client.get(_PATH).json()["attempt"]
        assert got["answer"] == answer and got["phase"] == "choice"
        assert "choices" in got and "reason" not in got and "outcome" not in got
        retried = client.post(_PATH, json=save).json()
        assert retried == {"attempt": got, "replayed": True, "is_current": True}
        assert client.post(_PATH, json={**save, "answer": answer.strip()}).status_code == 409
        feedback = client.post(_PATH, json={**choice, "expected_revision": 1})
        assert feedback.status_code == 200
        completed = feedback.json()["attempt"]
        assert (completed["answer"], completed["outcome"]) == (answer, "abstain")
        assert completed["text_assessment"] == "not_evaluated"

    with closing(sqlite3.connect(tmp_path / "data.db")) as db:
        for table in (
            "applications", "application_events", "resumes", "interview_practice_cases",
            "mock_interview_attempts", "adaptive_practice_plans",
        ):
            assert db.execute(f"SELECT count(*) FROM {table}").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM standalone_practice_attempts").fetchone() == (1,)
        assert db.execute("SELECT count(*) FROM standalone_practice_receipts").fetchone() == (3,)


def test_practice_endpoint_rejects_foreign_origin_and_invalid_input_without_echo(tmp_path: Path):
    with TestClient(_app(tmp_path)) as client:
        foreign = {"Origin": "https://example.test"}
        assert client.get(_PATH, headers=foreign).status_code == 403
        assert client.post(_PATH, headers=foreign, json=_START).status_code == 403
        assert client.post(_PATH, headers={"Sec-Fetch-Site": "cross-site"}, json=_START).status_code == 403
        assert client.get(_PATH).json()["attempt"] is None
        for payload in (
            {**_START, "owner": "private-field"},
            {**_START, "lesson_version": 2},
            {**_START, "action": "retest", "attempt_id": True, "expected_revision": 0},
            {**_START, "action": "save_answer", "attempt_id": 1, "expected_revision": 0,
             "answer": "私" * 2_667},
        ):
            response = client.post(_PATH, json=payload)
            assert response.status_code == 422
            assert response.json() == {"error_code": "standalone_practice_invalid"}
            assert response.headers["cache-control"] == "no-store"
        assert client.post(_PATH, data={"action": "start"}).status_code == 422
        assert client.post(
            _PATH, content=b" " * 50_001, headers={"Content-Type": "application/json"},
        ).status_code == 422
        assert client.get(_PATH).json()["attempt"] is None
        assert client.post(_PATH, headers={"Origin": "http://testserver"}, json=_START).status_code == 200


def test_switch_to_fixed_contrast_preserves_both_attempts(tmp_path: Path):
    with TestClient(_app(tmp_path)) as client:
        def post(action, key, attempt=None, **extra):
            target = {} if attempt is None else {
                "attempt_id": attempt["attempt_id"], "expected_revision": attempt["revision"],
            }
            return client.post(_PATH, json={
                **target, **extra, "action": action, "idempotency_key": "contrast-test-" + key,
            })

        first = post("start", "start").json()["attempt"]
        assert post("transfer", "too-early", first).status_code == 409
        expiry = post("save_answer", "expiry-answer", first, answer="  核对业务结果\n").json()["attempt"]
        expiry = post("choose", "expiry-choice", expiry,
                      choice_id="reconcile_business_outcome").json()["attempt"]
        assert expiry["transfer_available"] is True
        assert post("transfer", "pin-forgery", expiry, question_id="invented").status_code == 422
        contrast = post("transfer", "switch", expiry).json()["attempt"]
        assert contrast["identity"][-1] == "retry_timeout.v1"
        assert contrast["attempt_id"] != expiry["attempt_id"]
        assert set(contrast).isdisjoint({"answer", "choices", "outcome", "transfer_available"})
        assert "comparison" not in client.get(_PATH).json()
        assert post("transfer", "switch", expiry).json() == {
            "attempt": contrast, "replayed": True, "is_current": True,
        }
        assert post("retest", "stale-retest", expiry).status_code == 409
        saved = post("save_answer", "contrast-answer", contrast, answer="  查原键\n").json()["attempt"]
        assert "reason" not in saved and "outcome" not in saved
        assert post("choose", "old-choice", saved, choice_id="reconcile_business_outcome").status_code == 422
    with TestClient(_app(tmp_path)) as client:
        view = client.get(_PATH).json()
        assert view["attempt"] == saved and "comparison" not in view
        done_response = post("choose", "contrast-choice", saved, choice_id="query_same_key").json()
        assert "comparison" not in done_response and "comparison" not in done_response["attempt"]
        done = done_response["attempt"]
        assert done["outcome"] == "supported" and done["transfer_available"] is False
        previous = client.get(_PATH).json()["comparison"]["previous"]
        assert previous["answer"] == "  核对业务结果\n"
        assert previous["outcome"] == "supported" and "业务事实" in previous["selected"]
        assert post("transfer", "again-switch", done).status_code == 409
        repeated = post("retest", "same-question", done).json()["attempt"]
        assert repeated["identity"] == contrast["identity"]
        assert repeated["attempt_id"] not in (expiry["attempt_id"], contrast["attempt_id"])
        replay = post("choose", "contrast-choice", saved, choice_id="query_same_key").json()
        assert replay == {"attempt": done, "replayed": True, "is_current": False}
        assert "comparison" not in client.get(_PATH).json()
    with closing(sqlite3.connect(tmp_path / "data.db")) as db:
        assert db.execute("SELECT question_id, answer FROM standalone_practice_attempts ORDER BY id").fetchall() == [
            ("expired_receipt.v1", "  核对业务结果\n"), ("retry_timeout.v1", "  查原键\n"), ("retry_timeout.v1", None),
        ]
        assert db.execute("SELECT count(*) FROM standalone_practice_receipts").fetchone() == (7,)
