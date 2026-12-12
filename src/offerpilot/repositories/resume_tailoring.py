"""Read local evidence and atomically create one reviewed, job-specific resume.

See docs/architecture/code-map/materials.md. The read path is opt-in. It never
loads chat memory, notes for display, or material kits into the tailoring UI.
"""
from __future__ import annotations

import hashlib
import json
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session, sessionmaker

from offerpilot.models import (
    Application, ApplicationJDVersion, InterviewStory, InterviewStoryVersion,
    Resume, ResumeTailoringReceipt,
)
from offerpilot.repositories.interview_stories import derive_story_source_states
from offerpilot.resume_export import ResumeExportError
from offerpilot.resume_structured_import import source_fingerprint
from offerpilot.resume_tailoring import ConfirmTailoring, TailoringError, make_child, read_content
from offerpilot.schemas import resume_payload

HISTORY_LIMIT = 20


def _digest(value: Any) -> str:
    data = json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(data.encode()).hexdigest()


def _resume_hash(row: Resume) -> str:
    return _digest([source_fingerprint(row), row.title, row.parent_resume_id, row.is_master])


def _context(
    session: Session, resume_id: int, application_id: int, version_id: int,
) -> tuple[Resume, Application, ApplicationJDVersion, str]:
    app = session.get(Application, application_id)
    resume = session.get(Resume, resume_id)
    if not app or app.deleted_at or not resume or resume.deleted_at:
        raise TailoringError("not_found", 404)
    jd = session.scalar(select(ApplicationJDVersion).where(
        ApplicationJDVersion.application_id == app.id,
    ).order_by(ApplicationJDVersion.version_number.desc()).limit(1))
    if not jd or jd.id != version_id or not jd.jd_text.strip():
        raise TailoringError("source_changed", 409)
    return resume, app, jd, _digest([
        _resume_hash(resume), app.id, app.company_name, app.position_name, jd.id, jd.jd_text,
    ])


def _history(row: Resume | None) -> dict[str, Any] | None:
    if not row or row.deleted_at or row.source in {"sample", "sample_copy"}:
        return None
    try:
        content, _ = read_content(row)
    except ResumeExportError:
        return None
    # Never suggest a previous upload's raw text, contact info or skill list.
    lines = [s for kind in ("experience", "projects") for item in content.get(kind, [])
             for s in item.get("highlights", [])]
    lines.extend(content.get("additional_text", "").splitlines())
    return _hint("history", row.id, row.title, _resume_hash(row), lines)


def _story(session: Session, row: InterviewStory | None) -> dict[str, Any] | None:
    if not row or row.status != "active" or not row.current_version_id:
        return None
    version = session.get(InterviewStoryVersion, row.current_version_id)
    if not version or version.story_id != row.id or not version.confirmed_at:
        return None
    states = derive_story_source_states(session, version)
    if any(s["state"] not in {"current", "frozen_user_assertion"} for s in states):
        return None
    linked = {s["target_id"] for s in states if s["target_kind"] == "block"}
    blocks = json.loads(version.content_json)["blocks"]
    lines = [b["text"] for b in blocks if b["kind"] in {"action", "result"}
             and b["fact_mode"] == "evidence_backed" and b["id"] in linked]
    fingerprint = _digest([row.id, row.story_revision, row.title, version.id, version.content_json])
    return _hint("story", row.id, row.title, fingerprint, lines)


def _hint(kind: str, row_id: int, title: str, fingerprint: str, lines: list[str]) -> dict[str, Any] | None:
    excerpts = list(dict.fromkeys(s.strip() for s in lines if 2 <= len(s.strip()) <= 400))[:40]
    if not excerpts:
        return None
    return {"kind": kind, "id": row_id, "title": title, "fingerprint": fingerprint, "lines": excerpts}


def _check_references(session: Session, resume_id: int, command: ConfirmTailoring) -> None:
    checked: set[tuple[str, int, str]] = set()
    for edit in command.edits:
        ref = edit.reference
        if not ref or (ref.kind, ref.id, ref.fingerprint) in checked:
            continue
        if ref.kind == "story":
            hint = _story(session, session.get(InterviewStory, ref.id))
        else:
            hint = _history(session.get(Resume, ref.id)) if ref.id != resume_id else None
        if not hint or hint["fingerprint"] != ref.fingerprint:
            raise TailoringError("reference_changed", 409)
        checked.add((ref.kind, ref.id, ref.fingerprint))


class ResumeTailoringRepository:
    def __init__(self, sessions: sessionmaker[Session]):
        self._sessions = sessions

    def review(self, resume_id: int, application_id: int, version_id: int) -> dict[str, Any]:
        with self._sessions() as session:
            session.execute(text("BEGIN"))
            resume, app, jd, digest = _context(session, resume_id, application_id, version_id)
            content, empty = read_content(resume)
            history = session.scalars(select(Resume).where(
                Resume.id != resume_id, Resume.deleted_at.is_(None),
                Resume.source.not_in(("sample", "sample_copy")),
            ).order_by(Resume.id.desc()).limit(HISTORY_LIMIT))
            hints = [_history(other) for other in history]
            stories = session.scalars(select(InterviewStory).where(
                InterviewStory.status == "active",
            ).order_by(InterviewStory.updated_at.desc(), InterviewStory.id.desc()).limit(HISTORY_LIMIT))
            hints.extend(_story(session, story) for story in stories)
            return {
                "application_id": app.id, "jd_version_id": jd.id, "jd": jd.jd_text,
                "resume_id": resume.id, "title": resume.title, "content": content, "empty": empty,
                "company": app.company_name, "position": app.position_name,
                "source_fingerprint": digest, "hints": [h for h in hints if h],
            }

    def save(self, resume_id: int, command: ConfirmTailoring) -> tuple[dict[str, Any], bool]:
        if not command.confirmed or command.title.strip() != command.title:
            raise TailoringError()
        request_hash = _digest([resume_id, command.model_dump()])
        with self._sessions() as session:
            session.execute(text("BEGIN IMMEDIATE"))
            receipt = session.get(ResumeTailoringReceipt, command.idempotency_key)
            if receipt:
                if receipt.request_hash != request_hash:
                    raise TailoringError("key_conflict", 409)
                saved = session.get(Resume, receipt.result_id)
                if not saved or saved.deleted_at or receipt.result_hash != _resume_hash(saved):
                    raise TailoringError("result_changed", 409)
                return resume_payload(saved), True

            parent, _, _, actual = _context(
                session, resume_id, command.application_id, command.jd_version_id,
            )
            if actual != command.source_fingerprint:
                raise TailoringError("source_changed", 409)
            _check_references(session, parent.id, command)
            child = make_child(parent, command)
            session.add(child)
            session.flush()
            session.add(ResumeTailoringReceipt(
                idempotency_key=command.idempotency_key, request_hash=request_hash,
                result_id=child.id, result_hash=_resume_hash(child),
            ))
            result = resume_payload(child)
            session.commit()
            return result, False
