import json
from datetime import datetime, timedelta, timezone

import pytest

from offerpilot.ai.mock_interview import generate_question
from offerpilot.ai.types import Assistant
from offerpilot.db import init_database
from offerpilot.models import Application, ApplicationEvent, ApplicationSubmissionSnapshot, InterviewPracticeCase, Resume
from offerpilot.repositories.application_jd_versions import ApplicationJDService
from offerpilot.repositories.application_outcomes import ApplicationOutcomesRepository, SubmissionSnapshotCreate
from offerpilot.repositories.resumes import ResumesRepository
from offerpilot.repositories.submission_practice_sources import (
    SubmissionPracticeSourceUnavailable,
    resolve_submission_practice_source,
)


@pytest.fixture
def archives(tmp_path):
    factory = init_database(tmp_path / "data.db")
    with factory() as session:
        resume = Resume(title="A", content_json=json.dumps({
            "contact": {"email": "private-contact-marker"},
            "raw_text": "private-import-marker",
            "projects": [{"name": "Historical project", "highlights": ["Implemented Kafka retry"],
                          "unrelated": "private-nested-marker"}],
        }))
        first = Application(company_name="A", position_name="Backend", status="applied")
        second = Application(company_name="B", position_name="Other", status="applied")
        session.add_all([resume, first, second])
        session.flush()
        resume_id, first_id, second_id = resume.id, first.id, second.id
        session.commit()
    versions = ApplicationJDService(factory)
    repo = ApplicationOutcomesRepository(factory)

    def capture(app_id, text, key, previous=None):
        jd = versions.create_version(app_id, jd_text=text, source_url=None, source_kind="ui",
            expected_current_version_id=previous, idempotency_key=f"jd-{key}").version
        snapshot = repo.create_snapshot(SubmissionSnapshotCreate(
            application_id=app_id, resume_id=resume_id, jd_version_id=jd.id, material_kit_id=None,
            submitted_at=datetime.now(timezone.utc), note="private-note-marker", source_kind="ui",
            idempotency_key=f"archive-{key}",
        )).value
        return snapshot.id, jd.id

    first_archive, original_jd = capture(first_id, "Kafka JD A", "original-archive")
    ResumesRepository(factory).update(resume_id, {"content_json": {
        "projects": [{"highlights": ["Redis live replacement"]}],
    }})
    newer, _ = capture(first_id, "newer JD", "newer-archive", original_jd)
    other, _ = capture(second_id, "unrelated JD B", "unrelated-archive")
    return factory, first_id, first_archive, newer, other, second_id


class Model:
    supports_json_schema = False

    def __init__(self):
        self.inputs = []
        self.error = False

    def complete(self, messages, tools, **kwargs):
        payload = json.loads(messages[-1].content)
        self.inputs.append(payload)
        if self.error:
            raise RuntimeError("simulated unknown provider response")
        catalog = payload["evidence_catalog"]
        turns = [row for row in catalog if row["source"] == "turn"]
        return Assistant(content=json.dumps({
            "question": "How did you validate the fallback?" if turns else "How did you use Kafka?",
            "evidence_ids": [turns[-1]["id"]] if turns else [catalog[0]["id"]],
        }))


def test_selected_archive_controls_model_evidence_after_live_edits(archives):
    factory, app, archive, _, _, _ = archives
    source = resolve_submission_practice_source(factory, application_id=app, archive_id=archive)
    assert source.archive_id == archive
    model = Model()
    first, _ = generate_question(model, source.provider_snapshot(), [])
    turns = [{"turn_no": 1, "question": first["question"], "answer": "I tested timeout fallback"}]
    follow, _ = generate_question(model, source.provider_snapshot(), turns)
    assert follow["evidence_refs"][0]["source"] == "turn"
    # Resolve the exact archive again rather than reconstructing from the live resume.
    assert resolve_submission_practice_source(factory, application_id=app, archive_id=archive) == source
    for payload in model.inputs:
        serialized = json.dumps(payload)
        assert "Kafka JD A" in serialized and "Implemented Kafka retry" in serialized
        for marker in ("Redis live replacement", "newer JD", "unrelated JD B", "private-"):
            assert marker not in serialized
    assert "I tested timeout fallback" in json.dumps(model.inputs[1])
    with factory() as session:
        assert session.query(InterviewPracticeCase).count() == 0
        assert session.query(ApplicationEvent).count() == 0
        assert session.query(ApplicationSubmissionSnapshot).count() == 3


def test_invalid_archive_fails_before_provider(archives):
    factory, app, archive, _, other, _ = archives
    for invalid in (other, 99999, True):
        with pytest.raises(SubmissionPracticeSourceUnavailable):
            resolve_submission_practice_source(factory, application_id=app, archive_id=invalid)
    with factory() as session:
        row = session.get(ApplicationSubmissionSnapshot, archive)
        row.resume_snapshot_json = '{"projects":[{"highlights":["substituted"]}]}'
        session.commit()
    with pytest.raises(SubmissionPracticeSourceUnavailable, match="unverifiable"):
        resolve_submission_practice_source(factory, application_id=app, archive_id=archive)


@pytest.mark.parametrize("invalid_source", ["jd_hash", "jd_owner", "jd_same_owner", "raw_only", "malformed", "non_object", "blank", "deleted_application"])
def test_invalid_source_is_not_replaced_by_live_content(archives, invalid_source):
    from offerpilot.repositories.json_contract import sha256_text
    factory, app, archive, newer, other, _ = archives
    with factory() as session:
        row = session.get(ApplicationSubmissionSnapshot, archive)
        if invalid_source == "jd_hash":
            row.jd_snapshot = "substituted JD"
        elif invalid_source in {"jd_owner", "jd_same_owner"}:
            alternative = other if invalid_source == "jd_owner" else newer
            row.jd_version_id = session.get(ApplicationSubmissionSnapshot, alternative).jd_version_id
        elif invalid_source in {"raw_only", "malformed", "non_object", "blank"}:
            row.resume_snapshot_json = {
                "raw_only": '{"raw_text":"historical raw file only"}',
                "malformed": "{",
                "non_object": "[]",
                "blank": '{"projects":[{"highlights":[" "]}]}',
            }[invalid_source]
            row.resume_snapshot_hash = sha256_text(row.resume_snapshot_json)
        else:
            session.get(Application, app).deleted_at = datetime.now(timezone.utc)
        session.commit()
    with pytest.raises(SubmissionPracticeSourceUnavailable):
        resolve_submission_practice_source(factory, application_id=app, archive_id=archive)


def test_archive_case_api_reuses_mock_engine_and_recovers_same_operation(archives, tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from offerpilot.api import create_app
    from offerpilot.models import MockInterviewAttempt

    factory, app, archive, newer, other, _ = archives
    monkeypatch.setattr("offerpilot.api.session_factory_for_data_dir", lambda _: factory)
    model = Model()
    with TestClient(create_app(data_dir=tmp_path, chat_model=model)) as client:
        def admission(selected, body):
            return client.post(f"/api/applications/{app}/submission-snapshots/{selected}/interview-practice-case", json=body)

        payload = {"idempotency_key": "archive-case-1"}
        assert admission(other, payload).status_code == 409
        assert admission(archive, {**payload, "jd_text": "client replacement"}).status_code == 422
        assert not model.inputs
        created = admission(archive, payload)
        assert created.status_code == 201, created.text
        case = created.json()
        assert case["archive_origin"]["archive_id"] == archive
        assert case["jd_text_snapshot"] == "Kafka JD A"
        replay = admission(archive, payload)
        assert replay.status_code == 200 and replay.json() == case
        assert admission(newer, payload).status_code == 409
        base = f"/api/interview-practice-cases/{case['id']}/mock-interview/attempts"
        keys = {"attempt_idempotency_key": "attempt-1", "initial_question_idempotency_key": "question-1"}
        started = client.post(base, json=keys)
        assert started.status_code == 201, started.text
        attempt = started.json()
        assert attempt["archive_origin"] == case["archive_origin"]
        assert attempt["application_id"] is None and attempt["event_id"] is None
        assert client.post(base, json=keys).status_code == 200
        assert len(model.inputs) == 1
        url = f"{base}/{attempt['attempt_id']}"
        answer = {"turn_no": 1, "answer_text": "I tested timeout fallback", "turn_idempotency_key": "answer-1"}
        assert client.post(f"{url}/turns", json=answer).status_code in (200, 201)
        assert client.post(f"{url}/turns", json=answer).status_code == 200
        next_key = {"question_idempotency_key": "question-2"}
        model.error = True
        unknown = client.post(f"{url}/turns/2/question", json=next_key)
        assert unknown.status_code == 502 and unknown.json()["error_code"] == "mock_interview_question_result_unknown"
        assert client.get(url).json()["turns"][0]["answer"] == answer["answer_text"]
        assert client.post(f"{url}/turns/2/question", json=next_key).status_code != 201
        assert len(model.inputs) == 2
        # Only the original operation can recover after its lease expires; no new attempt.
        with factory() as session:
            session.get(MockInterviewAttempt, attempt["attempt_id"]).provider_lease_until = (
                datetime.now(timezone.utc) - timedelta(seconds=1)
            )
            session.commit()
        model.error = False
        follow = client.post(f"{url}/turns/2/question", json=next_key)
        assert follow.status_code == 201, follow.text
        assert client.post(f"{url}/turns/2/question", json=next_key).status_code == 200
        restored = client.get(url)
        assert restored.status_code == 200, restored.text
        assert restored.json()["archive_origin"] == case["archive_origin"]
        assert restored.json()["turns"][0]["answer"] == answer["answer_text"]
        other_case = admission(newer, {"idempotency_key": "archive-case-2"}).json()["id"]
        other_url = f"/api/interview-practice-cases/{other_case}/mock-interview/attempts/{attempt['attempt_id']}"
        assert client.get(other_url).status_code == 404
        assert client.post(f"{other_url}/turns/2/question", json=next_key).status_code == 404
        assert len(model.inputs) == 3
        for request in model.inputs:
            evidence = json.dumps(request)
            assert "Kafka JD A" in evidence and "Implemented Kafka retry" in evidence
            assert "archive_origin" not in evidence and "private-" not in evidence
            assert "content_sha256" not in evidence and "resume_id" not in evidence
            assert "Redis live replacement" not in evidence and "unrelated JD B" not in evidence
        assert answer["answer_text"] in json.dumps(model.inputs[1])
        with factory() as session:
            frozen = session.get(MockInterviewAttempt, attempt["attempt_id"])
            assert json.loads(frozen.input_snapshot_json)["archive_origin"] == case["archive_origin"]
            assert session.query(ApplicationEvent).count() == 0
            session.get(Application, app).deleted_at = datetime.now(timezone.utc)
            session.commit()
        assert client.post(base, json=keys).status_code == 409
        assert len(model.inputs) == 3


def test_migration_preserves_legacy_case_and_no_archive_foreign_key(tmp_path):
    import sqlite3
    from offerpilot.repositories.interview_practice_cases import InterviewPracticeCaseRepository
    db = tmp_path / "legacy.db"
    factory = init_database(db)
    with factory() as session:
        resume = Resume(title="legacy", content_json='{"projects":[{"name":"old"}]}')
        session.add(resume)
        session.commit()
        rid = resume.id
    original, _ = InterviewPracticeCaseRepository(factory).create_or_replay(
        idempotency_key="legacy-case", jd_text="legacy JD", position_name="old", resume_id=rid,
    )
    factory.kw["bind"].dispose()
    with sqlite3.connect(db) as connection:
        connection.execute("DROP TABLE interview_practice_origins")
        connection.execute("DELETE FROM schema_migrations WHERE version='0048_submission_practice_origin'")
    reopened = init_database(db)
    old = InterviewPracticeCaseRepository(reopened).get(original.id)
    assert old.archive_origin_json is None and old.jd_text_snapshot == "legacy JD"
    with sqlite3.connect(db) as connection:
        assert [row[2] for row in connection.execute("PRAGMA foreign_key_list(interview_practice_origins)")] == [
            "interview_practice_cases"
        ]
        assert connection.execute("PRAGMA foreign_key_check").fetchall() == []


@pytest.mark.parametrize("origin_failure", ["missing", "substitution"])
def test_origin_loss_cannot_be_replayed_as_generic_case(archives, tmp_path, monkeypatch, origin_failure):
    from fastapi.testclient import TestClient
    from offerpilot.api import create_app
    from offerpilot.models import InterviewPracticeOrigin
    factory, app, archive, newer, _, _ = archives
    monkeypatch.setattr("offerpilot.api.session_factory_for_data_dir", lambda _: factory)
    model = Model()
    with TestClient(create_app(data_dir=tmp_path, chat_model=model)) as client:
        created = client.post(f"/api/applications/{app}/submission-snapshots/{archive}/interview-practice-case",
                              json={"idempotency_key": "first-origin"})
        assert created.status_code == 201
        case = created.json()["id"]
        base = f"/api/interview-practice-cases/{case}/mock-interview/attempts"
        keys = {"attempt_idempotency_key": "first-attempt", "initial_question_idempotency_key": "first-question"}
        assert client.post(base, json=keys).status_code == 201
        with factory() as session:
            origin = session.get(InterviewPracticeOrigin, case)
            if origin_failure == "missing":
                session.delete(origin)
            else:
                origin.origin_json = json.dumps(resolve_submission_practice_source(
                    factory, application_id=app, archive_id=newer
                ).origin())
            session.commit()
        assert client.get(f"/api/interview-practice-cases/{case}").json()["source_status"] == "source_changed"
        assert client.post(base, json=keys).status_code == 409
        assert client.post(base, json={**keys, "attempt_idempotency_key": "second-attempt"}).status_code == 409
        assert len(model.inputs) == 1


@pytest.mark.parametrize("predecessor", [False, True])
def test_archive_origin_backup_stage_recovery(archives, tmp_path, predecessor):
    import sqlite3
    from zipfile import ZipFile
    from offerpilot.backup_archive import stage_archive
    from offerpilot.backup_export import export_archive
    from offerpilot.repositories.interview_practice_cases import InterviewPracticeCaseRepository
    from tests.test_memory_metadata_backup import pack

    factory, app, archive, _, _, _ = archives
    cases = InterviewPracticeCaseRepository(factory)
    if predecessor:
        with factory() as session:
            rid = session.get(ApplicationSubmissionSnapshot, archive).resume_id
        case, _ = cases.create_or_replay(idempotency_key="legacy-restore",
                                        position_name="ordinary", jd_text="ordinary JD", resume_id=rid)
    else:
        case, _ = cases.create_or_replay_archive(application_id=app, archive_id=archive,
                                                 idempotency_key="archive-restore")
    factory.kw["bind"].dispose()
    payload = export_archive(tmp_path, "{}")
    zip_path = tmp_path / "backup.zip"
    zip_path.write_bytes(payload)
    if predecessor:
        extracted = tmp_path / "extracted"
        with ZipFile(zip_path) as zipped:
            zipped.extractall(extracted)
        with sqlite3.connect(extracted / "data.db") as db:
            db.execute("DROP TABLE interview_practice_origins")
            db.execute("DELETE FROM schema_migrations WHERE version='0048_submission_practice_origin'")
        pack(extracted, zip_path)
    stage = tmp_path / "stage"
    metadata = stage_archive(zip_path, stage, tmp_path / "data.db")
    assert metadata["schema_upgrade"] == ("submission_practice_origin_v1" if predecessor else None)
    restored = init_database(stage / "data.db")
    loaded = InterviewPracticeCaseRepository(restored).get(case.id)
    assert loaded.archive_origin_json == case.archive_origin_json
    assert loaded.jd_text_snapshot == case.jd_text_snapshot
    if not predecessor:
        replay, created = InterviewPracticeCaseRepository(restored).create_or_replay_archive(
            application_id=app, archive_id=archive, idempotency_key="archive-restore")
        assert not created and replay.id == case.id
