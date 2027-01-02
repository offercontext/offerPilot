from __future__ import annotations

# 业务地图：docs/architecture/code-map/interview.md（快速模拟案例）；问答执行见 interview-mock.md。

import json
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session, sessionmaker

from offerpilot.models import InterviewPracticeCase, InterviewPracticeOrigin, Resume
from offerpilot.repositories.json_contract import canonical_json, parse_json_object, sha256_text
from offerpilot.repositories.submission_practice_sources import (
    SubmissionPracticeSourceUnavailable,
    resolve_submission_practice_source_in_session,
)


class InterviewPracticeCaseValidationError(ValueError):
    pass


class InterviewPracticeCaseIdempotencyConflict(ValueError):
    pass


def validate_context(
    *,
    context_kind: str,
    application_id: int | None,
    event_id: int | None,
    practice_case_id: int | None,
) -> None:
    if context_kind == "application_event":
        valid = application_id is not None and event_id is not None and practice_case_id is None
    elif context_kind == "quick_practice":
        valid = application_id is None and event_id is None and practice_case_id is not None
    else:
        valid = False
    if not valid:
        raise InterviewPracticeCaseValidationError("mock interview context is invalid")


class InterviewPracticeCaseRepository:
    def __init__(self, session_factory: sessionmaker[Session]):
        self._session_factory = session_factory

    def create_or_replay(
        self,
        *,
        idempotency_key: str,
        position_name: str,
        jd_text: str,
        resume_id: int,
    ) -> tuple[InterviewPracticeCase, bool]:
        # 案例冻结岗位、JD 与简历快照，不创建正式投递或日程。
        # 重放前读取当前简历并纳入请求指纹，因此同 key 下简历内容变化会冲突。
        position_name = _validate_text("position_name", position_name, maximum=200)
        if not isinstance(jd_text, str) or not jd_text.strip() or len(jd_text) > 100_000:
            raise InterviewPracticeCaseValidationError("jd_text must contain 1-100000 characters")
        if not isinstance(idempotency_key, str) or not 1 <= len(idempotency_key) <= 128:
            raise InterviewPracticeCaseValidationError("idempotency_key must contain 1-128 characters")
        if not isinstance(resume_id, int) or resume_id < 1:
            raise InterviewPracticeCaseValidationError("resume_id must be a positive integer")

        with self._session_factory() as session:
            session.execute(text("BEGIN IMMEDIATE"))
            resume = session.scalar(
                select(Resume).where(Resume.id == resume_id, Resume.deleted_at.is_(None))
            )
            if resume is None:
                raise InterviewPracticeCaseValidationError("resume is not available")
            resume_snapshot = _resume_snapshot(resume.content_json, resume.parsed_data)
            request_fingerprint = sha256_text(
                canonical_json(
                    {
                        "position_name": position_name,
                        "jd_text": jd_text,
                        "resume_id": resume_id,
                        "resume_snapshot": resume_snapshot,
                    }
                )
            )
            existing = session.scalar(
                select(InterviewPracticeCase).where(
                    InterviewPracticeCase.idempotency_key == idempotency_key
                )
            )
            if existing is not None:
                if existing.request_fingerprint_sha256 != request_fingerprint:
                    raise InterviewPracticeCaseIdempotencyConflict(
                        "interview practice case input changed"
                    )
                session.expunge(existing)
                return existing, False

            case = InterviewPracticeCase(
                idempotency_key=idempotency_key,
                request_fingerprint_sha256=request_fingerprint,
                position_name_snapshot=position_name,
                jd_text_snapshot=jd_text,
                jd_fingerprint_sha256=sha256_text(jd_text),
                resume_id=resume_id,
                resume_content_snapshot_json=resume_snapshot,
                resume_fingerprint_sha256=sha256_text(resume_snapshot),
                status="active",
            )
            session.add(case)
            session.commit()
            session.refresh(case)
            session.expunge(case)
            return case, True

    def create_or_replay_archive(
        self, *, application_id: int, archive_id: int, idempotency_key: str,
        expected_origin: dict[str, Any] | None = None,
    ) -> tuple[InterviewPracticeCase, bool]:
        if not isinstance(idempotency_key, str) or not 1 <= len(idempotency_key) <= 128:
            raise InterviewPracticeCaseValidationError("idempotency_key must contain 1-128 characters")
        with self._session_factory() as session:
            session.execute(text("BEGIN IMMEDIATE"))
            source = resolve_submission_practice_source_in_session(
                session, application_id=application_id, archive_id=archive_id
            )
            if expected_origin is not None and source.origin() != expected_origin:
                raise SubmissionPracticeSourceUnavailable("submission origin changed")
            if len(source.jd_text) > 100_000:
                raise InterviewPracticeCaseValidationError("jd_text must contain 1-100000 characters")
            origin = canonical_json(source.origin())
            fingerprint = sha256_text(canonical_json({
                "origin": source.origin(), "resume_evidence_json": source.resume_evidence_json,
            }))
            existing = session.scalar(select(InterviewPracticeCase).where(
                InterviewPracticeCase.idempotency_key == idempotency_key
            ))
            if existing is not None:
                if existing.request_fingerprint_sha256 != fingerprint:
                    raise InterviewPracticeCaseIdempotencyConflict("interview practice case input changed")
                verify_archive_case(session, existing)
                if existing.archive_origin_json != origin:
                    raise SubmissionPracticeSourceUnavailable("submission evidence unverifiable")
                session.expunge(existing)
                return existing, False
            case = InterviewPracticeCase(
                idempotency_key=idempotency_key,
                request_fingerprint_sha256=fingerprint,
                position_name_snapshot=f"投递档案 #{archive_id}",
                jd_text_snapshot=source.jd_text,
                jd_fingerprint_sha256=source.jd_source_hash,
                resume_id=source.resume_id,
                resume_content_snapshot_json=source.resume_evidence_json,
                resume_fingerprint_sha256=sha256_text(source.resume_evidence_json),
                archive_origin=InterviewPracticeOrigin(origin_json=origin),
                status="active",
            )
            session.add(case)
            session.commit()
            session.refresh(case)
            session.expunge(case)
            return case, True

    def get(self, case_id: int) -> InterviewPracticeCase | None:
        with self._session_factory() as session:
            case = session.get(InterviewPracticeCase, case_id)
            if case is not None:
                session.expunge(case)
            return case

    def get_with_source_status(self, case_id: int) -> tuple[InterviewPracticeCase, str] | None:
        with self._session_factory() as session:
            session.execute(text("BEGIN"))
            case = session.get(InterviewPracticeCase, case_id)
            if case is None:
                return None
            status = _source_status(session, case)
            session.expunge(case)
            return case, status

    def list_with_source_status(
        self, *, limit: int = 50, before_id: int | None = None
    ) -> list[tuple[InterviewPracticeCase, str]]:
        if not isinstance(limit, int) or not 1 <= limit <= 200:
            raise InterviewPracticeCaseValidationError("limit must be between 1 and 200")
        with self._session_factory() as session:
            session.execute(text("BEGIN"))
            statement = select(InterviewPracticeCase)
            if before_id is not None:
                if not isinstance(before_id, int) or before_id < 1:
                    raise InterviewPracticeCaseValidationError("before_id must be positive")
                statement = statement.where(InterviewPracticeCase.id < before_id)
            rows = list(session.scalars(
                statement.order_by(InterviewPracticeCase.id.desc()).limit(limit)
            ))
            result = [(row, _source_status(session, row)) for row in rows]
            for row in rows:
                session.expunge(row)
            return result

    def list(self, *, limit: int = 50, before_id: int | None = None) -> list[InterviewPracticeCase]:
        return [case for case, _ in self.list_with_source_status(limit=limit, before_id=before_id)]

    def archive(self, case_id: int) -> InterviewPracticeCase:
        case, _ = self.archive_with_source_status(case_id)
        return case

    def archive_with_source_status(self, case_id: int) -> tuple[InterviewPracticeCase, str]:
        with self._session_factory() as session:
            case = session.get(InterviewPracticeCase, case_id)
            if case is None:
                raise InterviewPracticeCaseValidationError("practice case not found")
            if case.status != "archived":
                case.status = "archived"
                case.archived_at = datetime.now(timezone.utc)
                session.commit()
                session.refresh(case)
            status = _source_status(session, case)
            session.expunge(case)
            return case, status


def _source_status(session: Session, case: InterviewPracticeCase) -> str:
    try:
        verify_archive_case(session, case)
    except SubmissionPracticeSourceUnavailable:
        return "source_changed"
    return "current"


def verify_archive_case(session: Session, case: InterviewPracticeCase) -> dict[str, object] | None:
    """Validate source authority and immutable case before claims; legacy case has no archive."""
    if case.archive_origin_json is None:
        # A missing archive origin must not silently degrade to generic quick practice.
        # The old request fingerprint is reproducible from the legacy frozen fields.
        legacy = sha256_text(canonical_json({
            "position_name": case.position_name_snapshot,
            "jd_text": case.jd_text_snapshot,
            "resume_id": case.resume_id,
            "resume_snapshot": case.resume_content_snapshot_json,
        }))
        if case.request_fingerprint_sha256 != legacy:
            raise SubmissionPracticeSourceUnavailable("submission evidence unverifiable")
        return None
    try:
        origin = parse_json_object("archive origin", case.archive_origin_json)
        source = resolve_submission_practice_source_in_session(
            session, application_id=origin["application_id"], archive_id=origin["archive_id"]
        )
        if (
            canonical_json(source.origin()) != case.archive_origin_json
            or case.request_fingerprint_sha256 != sha256_text(canonical_json({
                "origin": source.origin(), "resume_evidence_json": source.resume_evidence_json,
            }))
            or case.position_name_snapshot != f"投递档案 #{source.archive_id}"
            or case.jd_text_snapshot != source.jd_text
            or case.jd_fingerprint_sha256 != source.jd_source_hash
            or case.resume_id != source.resume_id
            or case.resume_content_snapshot_json != source.resume_evidence_json
            or case.resume_fingerprint_sha256 != sha256_text(source.resume_evidence_json)
        ):
            raise SubmissionPracticeSourceUnavailable("submission evidence unverifiable")
        return origin
    except (ValueError, KeyError) as exc:
        raise SubmissionPracticeSourceUnavailable("submission evidence unverifiable") from exc


def _validate_text(name: str, value: str, *, maximum: int) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > maximum:
        raise InterviewPracticeCaseValidationError(f"{name} must contain 1-{maximum} characters")
    return value.strip()


def _resume_snapshot(content_json: str, parsed_data: str) -> str:
    try:
        parsed = json.loads(content_json or "{}")
    except (TypeError, ValueError, json.JSONDecodeError):
        parsed = {"parsed_data": parsed_data or ""}
    if not isinstance(parsed, dict):
        parsed = {"parsed_data": parsed_data or ""}
    return canonical_json(parsed)
