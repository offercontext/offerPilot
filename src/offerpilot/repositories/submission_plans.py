"""A reviewed selection and a submission archive have different lifetimes.

See docs/architecture/code-map/materials.md. The plan holds identities and
digests only. Material-kit drafts are never rewritten to fit the selection.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session, sessionmaker

from offerpilot import resume_export
from offerpilot.application_status import mark_first_status_timestamp
from offerpilot.models import (
    Application, ApplicationEvent, ApplicationJDVersion, ApplicationMaterialKit,
    ApplicationSubmissionPlan as Plan, ApplicationSubmissionSnapshot as Archive, Resume,
)
from offerpilot.repositories.application_outcomes import (
    ApplicationOutcomesRepository, SubmissionSnapshotCreate,
)
from offerpilot.repositories.json_contract import (
    JsonContractError, canonical_json, parse_json_object, sha256_text,
)
from offerpilot.submission_plan import ConfirmSubmission, PlanError, SelectResume


def _digest(*parts: Any) -> str:
    return sha256_text(canonical_json(parts))


def _utc(value: datetime) -> str:
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


def _job(db: Session, app_id: int) -> Application:
    app = db.get(Application, app_id)
    if not app or app.deleted_at:
        raise PlanError("not_found", 404)
    return app


def _latest(db: Session, app: Application) -> Plan | None:
    return db.scalar(select(Plan).where(Plan.application_id == app.id).order_by(Plan.id.desc()).limit(1))


def _current_jd(db: Session, app: Application) -> ApplicationJDVersion | None:
    return db.scalar(select(ApplicationJDVersion).where(
        ApplicationJDVersion.application_id == app.id,
    ).order_by(ApplicationJDVersion.version_number.desc()).limit(1))


def _source_hash(app: Application, jd: ApplicationJDVersion, resume: Resume) -> str:
    return _digest(app.id, app.company_name, app.position_name, jd.id, jd.jd_text,
                   resume_export.source_fingerprint(resume, "zh-CN"))


def _kit(db: Session, jd: ApplicationJDVersion, resume: Resume) -> dict[str, Any]:
    kit = db.scalar(select(ApplicationMaterialKit).where(ApplicationMaterialKit.application_id == jd.application_id))
    if not kit:
        return {"state": "none", "id": None}
    if kit.resume_id != resume.id or kit.jd_version_id != jd.id or kit.jd_snapshot != jd.jd_text:
        return {"state": "mismatch", "id": kit.id}
    if kit.status != "ready":
        # A legacy submitted marker does not authorize reusing this material.
        state = kit.status if kit.status in {"draft", "submitted"} else "invalid"
        return {"state": state, "id": kit.id}
    try:
        content = parse_json_object("kit", kit.content_json)
    except JsonContractError:
        return {"state": "invalid", "id": kit.id}
    return {"state": "ready", "id": kit.id, "content": content}


def _candidate(
    db: Session, app: Application, jd: ApplicationJDVersion | None, resume_id: int,
    plan: Plan | None,
) -> dict[str, Any]:
    resume = db.get(Resume, resume_id)
    if not resume or resume.deleted_at or not jd or not jd.jd_text.strip():
        raise PlanError()
    try:
        resume_export.check_characters(resume_export.snapshot(resume, "zh-CN"))
    except resume_export.ResumeExportError as error:
        raise PlanError("unexportable", 422) from error
    kit = _kit(db, jd, resume)
    source = _source_hash(app, jd, resume)
    # A concurrent selection, archive, stage transition, or kit edit invalidates
    # the confirmation page even if its resume and JD identifiers are unchanged.
    last_archive = db.scalar(select(Archive.id).where(Archive.application_id == app.id)
                             .order_by(Archive.id.desc()).limit(1))
    token = _digest(source, app.status, plan.id if plan else None, plan.snapshot_id if plan else None,
                    last_archive, kit)
    return {
        "resume_id": resume.id, "resume_title": resume.title,
        "content": resume_export.exportable_content(resume),
        "jd_version_id": jd.id, "jd_version_number": jd.version_number, "jd_text": jd.jd_text,
        "material": kit, "review_hash": token,
    }


def _selection(
    db: Session, plan: Plan, app: Application, jd: ApplicationJDVersion | None,
) -> dict[str, Any]:
    previous = db.get(ApplicationJDVersion, plan.jd_version_id)
    if not previous or previous.application_id != app.id:
        raise PlanError()
    resume = db.get(Resume, plan.resume_id)
    reason = None
    if not resume or resume.deleted_at:
        reason = "missing"
    elif not jd or jd.id != plan.jd_version_id:
        reason = "jd"
    elif plan.source_hash != _source_hash(app, jd, resume):
        reason = "source"
    snapshot = db.get(Archive, plan.snapshot_id) if plan.snapshot_id is not None else None
    if plan.snapshot_id and (not snapshot or snapshot.application_id != app.id
                             or snapshot.resume_id != plan.resume_id or snapshot.jd_version_id != previous.id):
        raise PlanError()
    return {
        "id": plan.id, "state": "archived" if snapshot else "stale" if reason else "ready",
        "reason": reason, "resume_id": plan.resume_id, "resume_title": plan.resume_title,
        "jd_version_id": plan.jd_version_id, "jd_version_number": previous.version_number,
        "snapshot_id": plan.snapshot_id, "submitted_at": _utc(snapshot.submitted_at) if snapshot else None,
    }


def _result(plan: Plan, confirmation: bool) -> dict[str, Any]:
    return {"application_id": plan.application_id, "resume_id": plan.resume_id,
            "jd_version_id": plan.jd_version_id, "selection_id": plan.id,
            "snapshot_id": plan.snapshot_id if confirmation else None}


class SubmissionPlanRepository:
    def __init__(self, sessions: sessionmaker[Session]):
        self._sessions = sessions

    def read(self, app_id: int, resume_id: int | None) -> dict[str, Any]:
        with self._sessions() as db:
            db.execute(text("BEGIN"))
            app = _job(db, app_id)
            jd = _current_jd(db, app)
            plan = _latest(db, app)
            selection = _selection(db, plan, app, jd) if plan else None
            if not resume_id and selection and selection["state"] == "ready":
                resume_id = selection["resume_id"]
            return {
                "application_id": app.id, "company": app.company_name, "position": app.position_name,
                "status": app.status, "selection": selection,
                "candidate": _candidate(db, app, jd, resume_id, plan) if resume_id else None,
            }

    def write(
        self, app_id: int, request: SelectResume | ConfirmSubmission,
    ) -> tuple[dict[str, Any], bool]:
        confirmation = isinstance(request, ConfirmSubmission)
        digest = _digest(app_id, request.model_dump(mode="json"))
        with self._sessions() as db:
            db.execute(text("BEGIN IMMEDIATE"))
            app = _job(db, app_id)
            key_column = Plan.confirmation_key if confirmation else Plan.selection_key
            prior = db.scalar(select(Plan).where(key_column == request.idempotency_key))
            if prior:
                if prior.application_id != app_id or digest != (
                    prior.confirmation_hash if confirmation else prior.selection_hash
                ):
                    raise PlanError("key_conflict")
                # Return the immutable receipt, never make a superseded plan current.
                return _result(prior, confirmation), True

            plan = _latest(db, app)
            jd = _current_jd(db, app)
            if not jd:
                raise PlanError()
            if isinstance(request, SelectResume):
                if jd.id != request.jd_version_id:
                    raise PlanError()
                resume_id = request.resume_id
            else:
                if not plan or plan.id != request.selection_id or plan.snapshot_id:
                    raise PlanError()
                resume_id = plan.resume_id

            candidate = _candidate(db, app, jd, resume_id, plan)
            if request.review_hash != candidate["review_hash"]:
                raise PlanError()
            resume = db.get(Resume, resume_id)
            assert resume is not None
            source = _source_hash(app, jd, resume)
            if isinstance(request, SelectResume):
                plan = Plan(
                    application_id=app_id, resume_id=resume_id, resume_title=resume.title,
                    jd_version_id=jd.id, source_hash=source,
                    selection_key=request.idempotency_key, selection_hash=digest,
                )
                db.add(plan)
            else:
                assert plan is not None
                if plan.source_hash != source or plan.jd_version_id != jd.id:
                    raise PlanError()
                kit = candidate["material"]
                if request.include_material and kit["state"] != "ready":
                    raise PlanError()
                archive = ApplicationOutcomesRepository(self._sessions, db).create_snapshot(
                    SubmissionSnapshotCreate(
                        application_id=app_id, resume_id=resume.id, jd_version_id=jd.id,
                        material_kit_id=kit["id"] if request.include_material else None,
                        submitted_at=request.submitted_at, note="", source_kind="ui",
                        idempotency_key="plan_" + request.idempotency_key,
                    ), export_only=True,
                )
                if archive.replayed:
                    raise PlanError("key_conflict")
                plan.snapshot_id = archive.value.id
                plan.confirmation_key = request.idempotency_key
                plan.confirmation_hash = digest
                if app.status == "pending":
                    app.status = "applied"
                    mark_first_status_timestamp(app, "applied", request.submitted_at)
                    app.updated_at = datetime.now(timezone.utc)
                event = ApplicationEvent(
                    application_id=app.id, event_type="custom", subtype="submission_confirmed",
                    scheduled_at=request.submitted_at, duration_minutes=0, status="done",
                    notes="用户确认已投递并保存投递档案",
                )
                event.tags = ["submission_snapshot", f"snapshot:{plan.snapshot_id}"]
                db.add(event)
            db.flush()
            result = _result(plan, confirmation)
            db.commit()
            return result, False
