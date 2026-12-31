"""Read-only admission boundary for a future archive-owned AI practice attempt.

Do not replace an archive by the live Resume/JD, and do not create a quick case
whose persisted source identity cannot identify this archive.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from sqlalchemy.orm import Session, sessionmaker

from offerpilot.models import Application, ApplicationJDVersion, ApplicationSubmissionSnapshot
from offerpilot.repositories.json_contract import canonical_json, parse_json_object, sha256_text


class SubmissionPracticeSourceUnavailable(ValueError):
    """The exact selected archive is unavailable or cannot be safely projected."""


@dataclass(frozen=True)
class SubmissionPracticeSource:
    application_id: int
    archive_id: int
    resume_id: int
    jd_version_id: int
    resume_source_hash: str
    jd_source_hash: str
    resume_evidence_json: str
    jd_text: str

    def origin(self) -> dict[str, Any]:
        return {
            "schema_version": "submission-practice-origin-v1",
            "application_id": self.application_id,
            "archive_id": self.archive_id,
            "resume_id": self.resume_id,
            "jd_version_id": self.jd_version_id,
            "resume_source_hash": self.resume_source_hash,
            "jd_source_hash": self.jd_source_hash,
        }

    def provider_snapshot(self) -> dict[str, Any]:
        # Unlike the durable origin, the model payload only carries evidence.
        return {
            "resume": {"content_json": parse_json_object("practice evidence", self.resume_evidence_json)},
            "jd": {"text": self.jd_text},
            "selected_preparation": [],
        }


def public_archive_origin(value: Any) -> dict[str, Any] | None:
    """Only return the typed server-owned origin shape, never arbitrary stored fields."""
    ids = ("application_id", "archive_id", "resume_id", "jd_version_id")
    hashes = ("resume_source_hash", "jd_source_hash")
    if (
        not isinstance(value, dict)
        or set(value) != {"schema_version", *ids, *hashes}
        or value["schema_version"] != "submission-practice-origin-v1"
    ):
        return None
    if any(type(value[key]) is not int or value[key] <= 0 for key in ids):
        return None
    if any(
        not isinstance(value[key], str) or len(value[key]) != 64
        or any(char not in "0123456789abcdef" for char in value[key])
        for key in hashes
    ):
        return None
    return {key: value[key] for key in ("schema_version", *ids, *hashes)}


def resolve_submission_practice_source(
    factory: sessionmaker[Session],
    *,
    application_id: int,
    archive_id: int,
) -> SubmissionPracticeSource:
    """Resolve the explicitly chosen archive in the current workspace database."""
    with factory() as session:
        return resolve_submission_practice_source_in_session(
            session, application_id=application_id, archive_id=archive_id
        )


def resolve_submission_practice_source_in_session(
    session: Session, *, application_id: int, archive_id: int
) -> SubmissionPracticeSource:
    if any(type(value) is not int or value <= 0 for value in (application_id, archive_id)):
        raise SubmissionPracticeSourceUnavailable("submission archive unavailable")
    application = session.get(Application, application_id)
    archive = session.get(ApplicationSubmissionSnapshot, archive_id)
    if (
        application is None
        or application.deleted_at is not None
        or archive is None
        or archive.application_id != application_id
    ):
        raise SubmissionPracticeSourceUnavailable("submission archive unavailable")
    jd_version = session.get(ApplicationJDVersion, archive.jd_version_id)
    if (
        jd_version is None
        or jd_version.application_id != application_id
        or jd_version.content_sha256 != archive.jd_snapshot_hash
        or jd_version.jd_text != archive.jd_snapshot
        or not archive.jd_snapshot.strip()
        or sha256_text(archive.jd_snapshot) != archive.jd_snapshot_hash
        or sha256_text(archive.resume_snapshot_json) != archive.resume_snapshot_hash
    ):
        raise SubmissionPracticeSourceUnavailable("submission evidence unverifiable")
    try:
        evidence = _practice_evidence(parse_json_object("submitted resume", archive.resume_snapshot_json))
    except ValueError as exc:
        raise SubmissionPracticeSourceUnavailable("submission evidence unverifiable") from exc
    if not evidence.get("experience") and not evidence.get("projects"):
        # Do not silently turn raw imported documents or a skill list into an
        # asserted project history. The caller can offer separate local practice.
        raise SubmissionPracticeSourceUnavailable("no structured submitted experience")
    return SubmissionPracticeSource(
        application_id=application_id,
        archive_id=archive.id,
        resume_id=archive.resume_id,
        jd_version_id=archive.jd_version_id,
        resume_source_hash=archive.resume_snapshot_hash,
        jd_source_hash=archive.jd_snapshot_hash,
        resume_evidence_json=canonical_json(evidence),
        jd_text=archive.jd_snapshot,
    )

def _practice_evidence(content: dict[str, Any]) -> dict[str, Any]:
    """Project explicitly supported resume evidence fields, not arbitrary nested text."""
    result: dict[str, Any] = {}
    for section, fields in (
        ("experience", ("company", "title", "start_date", "end_date")),
        ("projects", ("name", "role", "start_date", "end_date")),
    ):
        rows = content.get(section)
        if not isinstance(rows, list):
            continue
        projected: list[dict[str, Any]] = []
        for row in rows:
            if not isinstance(row, dict):
                # Preserve original path indices for citations.
                projected.append({})
                continue
            item: dict[str, Any] = {
                key: row[key] for key in fields if isinstance(row.get(key), str)
            }
            highlights = row.get("highlights")
            if isinstance(highlights, list):
                item["highlights"] = [entry if isinstance(entry, str) else "" for entry in highlights]
            elif isinstance(highlights, str):
                item["highlights"] = highlights
            projected.append(item)
        if any(
            any(
                v.strip() if isinstance(v, str) else any(entry.strip() for entry in v)
                for v in row.values()
            )
            for row in projected
        ):
            result[section] = projected
    return result
