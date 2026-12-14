"""Workspace analytics for the signed-in UI. Only select small, attributable facts."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Literal

from sqlalchemy import and_, exists, func, or_, select, text
from sqlalchemy.orm import Session, sessionmaker

from offerpilot.models import (
    Application,
    ApplicationEvent,
    ApplicationJDVersion,
    ApplicationOutcome,
    ApplicationSubmissionSnapshot,
    InterviewNote,
)
from offerpilot.repositories.application_outcomes import FEEDBACK_TAGS, RESULTS, STAGES

ReviewPeriod = Literal["30d", "90d", "all"]


@dataclass(frozen=True)
class ReviewOutcome:
    id: int
    stage: str
    result: str
    occurred_at: str
    has_external_feedback: bool
    feedback_tags: list[str]
    interview_event_id: int | None


@dataclass(frozen=True)
class ReviewArchive:
    id: int
    application_id: int
    resume_id: int
    jd_version_id: int
    submitted_at: str
    in_period: bool
    outcomes: list[ReviewOutcome] = field(default_factory=list)


@dataclass(frozen=True)
class ReviewInterview:
    id: int
    application_id: int
    round: int
    scheduled_at: str
    has_note: bool


@dataclass(frozen=True)
class StrategyReview:
    period: ReviewPeriod
    since: str | None
    as_of: str
    archives: list[ReviewArchive]
    interviews: list[ReviewInterview]


def _iso(value: datetime) -> str:
    # SQLite stores UTC without an offset in each of these three repositories.
    stamp = (
        value.replace(tzinfo=timezone.utc)
        if value.tzinfo is None
        else value.astimezone(timezone.utc)
    )
    return stamp.isoformat().replace("+00:00", "Z")


def _tags(value: str) -> list[str]:
    try:
        items = json.loads(value)
    except (TypeError, ValueError, RecursionError):
        return []
    if not isinstance(items, list):
        return []
    return sorted({item for item in items if isinstance(item, str) and item in FEEDBACK_TAGS})


def _archives(session: Session, since: datetime, end: datetime) -> list[ReviewArchive]:
    archive = ApplicationSubmissionSnapshot
    outcome = ApplicationOutcome
    linked = ApplicationEvent
    # Select a result only through its own submission. A new result on last
    # month's archive is relevant, but does not create a submission this month.
    eligible = and_(
        outcome.application_id == archive.application_id,
        outcome.submission_snapshot_id == archive.id,
        outcome.occurred_at >= archive.submitted_at,
        outcome.occurred_at.between(since, end),
        outcome.stage.in_(STAGES),
        outcome.result.in_(RESULTS),
        or_(
            outcome.application_event_id.is_(None),
            exists()
            .where(
                ApplicationEvent.id == outcome.application_event_id,
                ApplicationEvent.application_id == archive.application_id,
            )
            .correlate(archive, outcome),
        ),
    )
    query = (
        select(
            archive.id,
            archive.application_id,
            archive.resume_id,
            archive.jd_version_id,
            archive.submitted_at,
            outcome.id,
            outcome.stage,
            outcome.result,
            outcome.occurred_at,
            func.length(func.trim(outcome.feedback_text, " \t\r\n\v\f\u00a0\u3000")) > 0,
            outcome.feedback_tags_json,
            linked.id,
        )
        .select_from(archive)
        .join(Application, Application.id == archive.application_id)
        .join(
            ApplicationJDVersion,
            and_(
                ApplicationJDVersion.id == archive.jd_version_id,
                ApplicationJDVersion.application_id == archive.application_id,
            ),
        )
        .outerjoin(outcome, eligible)
        .outerjoin(
            linked,
            and_(
                linked.id == outcome.application_event_id,
                linked.application_id == archive.application_id,
                linked.event_type == "interview",
                outcome.stage == "interview",
            ),
        )
        .where(
            Application.deleted_at.is_(None),
            archive.submitted_at <= end,
            or_(archive.submitted_at >= since, outcome.id.is_not(None)),
        )
        .order_by(
            archive.submitted_at.desc(),
            archive.id.desc(),
            outcome.occurred_at.desc(),
            outcome.id.desc(),
        )
    )
    grouped: dict[int, ReviewArchive] = {}
    for (
        sid,
        app,
        resume,
        jd,
        stamp,
        oid,
        stage,
        result,
        occurred,
        feedback,
        tags,
        interview_event_id,
    ) in session.execute(query):
        if sid not in grouped:
            grouped[sid] = ReviewArchive(sid, app, resume, jd, _iso(stamp), stamp >= since)
        if oid is not None:
            grouped[sid].outcomes.append(
                ReviewOutcome(
                    oid,
                    stage,
                    result,
                    _iso(occurred),
                    bool(feedback),
                    _tags(tags),
                    interview_event_id,
                )
            )
    return list(grouped.values())


def _interviews(session: Session, since: datetime, end: datetime) -> list[ReviewInterview]:
    # Neither elapsed time nor an application's stage proves that a session
    # happened. Never assign an interview to a resume by date proximity.
    event = ApplicationEvent
    noted = exists().where(
        InterviewNote.application_id == event.application_id,
        InterviewNote.application_event_id == event.id,
    )
    query = (
        select(event.id, event.application_id, event.round, event.scheduled_at, noted)
        .join(Application, Application.id == event.application_id)
        .where(
            Application.deleted_at.is_(None),
            event.event_type == "interview",
            event.status.in_(("done", "completed")),
            event.scheduled_at.between(since, end),
        )
        .order_by(event.scheduled_at.desc(), event.id.desc())
    )
    return [
        ReviewInterview(eid, owner, number, _iso(stamp), has_note)
        for eid, owner, number, stamp, has_note in session.execute(query)
        if stamp is not None
    ]


def read_review(
    factory: sessionmaker[Session], period: ReviewPeriod, *, now: datetime
) -> StrategyReview:
    if now.utcoffset() is None or period not in ("30d", "90d", "all"):
        raise ValueError("Invalid strategy review window")
    end = now.astimezone(timezone.utc).replace(tzinfo=None)
    since = datetime.min if period == "all" else end - timedelta(days=30 if period == "30d" else 90)
    with factory() as session:
        # SQLite legacy transaction control otherwise reads two different snapshots.
        session.execute(text("BEGIN"))
        return StrategyReview(
            period,
            None if period == "all" else _iso(since),
            _iso(end),
            _archives(session, since, end),
            _interviews(session, since, end),
        )
