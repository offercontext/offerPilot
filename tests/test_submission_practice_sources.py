import json
from datetime import datetime, timezone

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

    def complete(self, messages, tools, **kwargs):
        payload = json.loads(messages[-1].content)
        self.inputs.append(payload)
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
