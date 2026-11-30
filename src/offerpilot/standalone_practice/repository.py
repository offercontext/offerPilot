from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping
from dataclasses import asdict, dataclass
from typing import cast

from sqlalchemy import select, text
from sqlalchemy.orm import Session, sessionmaker

from offerpilot.standalone_practice.lesson import (
    LESSONS,
    RETAINED,
    V1,
    Attempt,
    Lesson,
    Outcome,
    Phase,
    choose,
    project,
    save_first_answer,
)
from offerpilot.standalone_practice.models import StandalonePracticeAttempt, StandalonePracticeReceipt

_KEY = re.compile(r"[A-Za-z0-9_-]{16,128}")
_MAX_ID = 2**63 - 1


class PracticeConflict(ValueError):
    """The command cannot advance the current attempt."""


@dataclass(frozen=True)
class Start:
    pass


@dataclass(frozen=True)
class Retest:
    attempt_id: int
    revision: int


@dataclass(frozen=True)
class Transfer:
    attempt_id: int
    revision: int


@dataclass(frozen=True)
class ReviewLesson:
    attempt_id: int
    revision: int


@dataclass(frozen=True)
class SaveAnswer:
    attempt_id: int
    revision: int
    answer: str


@dataclass(frozen=True)
class Choose:
    attempt_id: int
    revision: int
    choice_id: str


Command = Start | Retest | Transfer | ReviewLesson | SaveAnswer | Choose


@dataclass(frozen=True)
class WriteResult:
    attempt: dict[str, object]
    replayed: bool
    is_current: bool


_COMMAND_KIND = {
    Start: "start.v1",
    Retest: "retest.v1",
    Transfer: "transfer.v1",
    ReviewLesson: "review_lesson.v1",
    SaveAnswer: "save_answer.v1",
    Choose: "choose.v1",
}


def _fingerprint(command: Command) -> str:
    encoded = json.dumps(
        {"kind": _COMMAND_KIND[type(command)], "input": asdict(command)},
        sort_keys=True, separators=(",", ":"), ensure_ascii=False,
    )
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


class PracticeRepository:
    def __init__(
        self,
        factory: sessionmaker[Session],
        *,
        default: Lesson = V1,
        lessons: Mapping[tuple[str, int, str, str], Lesson] = LESSONS,
    ) -> None:
        self._factory = factory
        self._default = default
        self._lessons = lessons

    def get(self, owner: str) -> dict[str, object] | None:
        with self._factory() as session:
            row = self._current(session, owner)
            return self._view(session, row) if row is not None else None

    def read_snapshot(self, owner: str) -> dict[str, object]:
        with self._factory() as session:
            # sqlite3 legacy mode does not BEGIN for a SELECT. Keep the current
            # row, predecessor and receipt on one short, deferred snapshot.
            session.execute(text("BEGIN"))
            row = self._current(session, owner)
            if row is None:
                return {"attempt": None}
            snapshot: dict[str, object] = {"attempt": self._view(session, row)}
            previous = self._verified_comparison_source(session, row)
            if previous is not None:
                snapshot["comparison"] = {"previous": previous}
            return snapshot

    def _verified_comparison_source(
        self, session: Session, current: StandalonePracticeAttempt,
    ) -> dict[str, object] | None:
        if (current.phase != "feedback" or self._domain(current).identity != RETAINED.identity
                or self._lessons.get(RETAINED.identity) != RETAINED or self._lessons.get(V1.identity) != V1):
            return None
        table = StandalonePracticeAttempt
        source = session.scalar(select(table).where(
            table.owner == current.owner, table.topic == current.topic, table.id < current.id,
        ).order_by(table.id.desc()).limit(1))
        # #95 always writes transfer and receipt in one transaction. Adjacency
        # proposes a predecessor; only the exact archived command proves it.
        if source is None or source.phase != "feedback" or self._domain(source).identity != V1.identity:
            return None
        receipt = StandalonePracticeReceipt
        proven = session.scalar(select(receipt.attempt_id).where(
            receipt.owner == current.owner, receipt.topic == current.topic,
            receipt.attempt_id == current.id,
            receipt.fingerprint == _fingerprint(Transfer(source.id, source.revision)),
        ).limit(1))
        if proven is None:
            return None
        selected = next((option.label for option in V1.choices if option.id == source.choice_id), None)
        if selected is None:
            return None
        return {"answer": source.answer, "selected": selected, "outcome": source.outcome}

    def execute(self, owner: str, *, key: str, command: Command) -> WriteResult:
        if not _KEY.fullmatch(key):
            raise ValueError("Invalid practice request key")
        if not isinstance(command, Start):
            if type(command.attempt_id) is not int or not 0 < command.attempt_id <= _MAX_ID:
                raise ValueError("Invalid practice attempt id")
            if type(command.revision) is not int or not 0 <= command.revision <= 3:
                raise ValueError("Invalid practice revision")
        if isinstance(command, SaveAnswer):
            if not command.answer.strip() or len(command.answer.encode("utf-8")) > 8_000:
                raise ValueError("Invalid first answer")
        if isinstance(command, Choose) and not 0 < len(command.choice_id) <= 64:
            raise ValueError("Invalid practice choice")

        topic = self._default.id
        digest = hashlib.sha256(key.encode("ascii")).hexdigest()
        fingerprint = _fingerprint(command)

        with self._factory() as session:
            # Serialize the receipt lookup, revision check, and write across processes.
            session.execute(text("BEGIN IMMEDIATE"))
            current = self._current(session, owner)
            receipt = session.get(StandalonePracticeReceipt, (owner, topic, digest))
            if receipt is not None:
                if receipt.fingerprint != fingerprint:
                    raise PracticeConflict("Practice key was used with different input")
                result = session.get(StandalonePracticeAttempt, receipt.attempt_id)
                if result is None or result.owner != owner or result.topic != topic:
                    raise PracticeConflict("Practice receipt cannot be resolved")
                is_current = current is not None and current.id == result.id
                return WriteResult(self._view(session, result), True, is_current)

            if isinstance(command, Start):
                if current is not None:
                    raise PracticeConflict("Practice has already started")
                result = self._new_attempt(session, owner, self._default)
            else:
                if (current is None or current.id != command.attempt_id
                        or current.revision != command.revision):
                    raise PracticeConflict("Practice attempt or revision changed")
                if isinstance(command, (Retest, Transfer)):
                    if current.phase != "feedback":
                        raise PracticeConflict("Finish the current attempt before starting another")
                    identity = self._domain(current).identity
                    lesson = self._lessons.get(identity)
                    if lesson is None:
                        raise PracticeConflict("Practice version unavailable")
                    if isinstance(command, Transfer):
                        if not self._can_transfer(session, current):
                            raise PracticeConflict("A new contrasting scenario is not available")
                        lesson = RETAINED
                    result = self._new_attempt(session, owner, lesson)
                else:
                    self._advance(current, command)
                    result = current

            session.add(StandalonePracticeReceipt(
                owner=owner, topic=topic, key_digest=digest,
                attempt_id=result.id, fingerprint=fingerprint,
            ))
            view = self._view(session, result)
            session.commit()
            return WriteResult(view, False, True)

    def _current(self, session: Session, owner: str) -> StandalonePracticeAttempt | None:
        table = StandalonePracticeAttempt
        return session.scalar(select(table).where(
            table.owner == owner, table.topic == self._default.id,
        ).order_by(table.id.desc()).limit(1))

    def _new_attempt(self, session: Session, owner: str, lesson: Lesson) -> StandalonePracticeAttempt:
        if lesson.id != self._default.id or self._lessons.get(lesson.identity) != lesson:
            raise PracticeConflict("Practice version unavailable")
        topic, version, rubric, question_id = lesson.identity
        row = StandalonePracticeAttempt(
            owner=owner, topic=topic, lesson_version=version, rubric=rubric, question_id=question_id,
            phase="prompt", reviewed_before_answer=False, revision=0,
        )
        session.add(row)
        session.flush()
        return row

    @staticmethod
    def _domain(row: StandalonePracticeAttempt) -> Attempt:
        return Attempt(
            (row.topic, row.lesson_version, row.rubric, row.question_id),
            cast(Phase, row.phase), row.answer, row.choice_id, cast(Outcome | None, row.outcome),
        )

    def _advance(
        self, row: StandalonePracticeAttempt, command: ReviewLesson | SaveAnswer | Choose,
    ) -> None:
        attempt = self._domain(row)
        lesson = self._lessons.get(attempt.identity)
        if lesson is None or lesson.identity != attempt.identity:
            raise PracticeConflict("Practice version unavailable")
        if isinstance(command, ReviewLesson):
            if attempt.phase != "prompt" or row.reviewed_before_answer:
                raise PracticeConflict("Only the first review before answering can be recorded")
            row.reviewed_before_answer = True
        else:
            if isinstance(command, SaveAnswer):
                if attempt.phase != "prompt":
                    raise PracticeConflict("The original answer is already locked")
                attempt = save_first_answer(attempt, command.answer)
            else:
                if attempt.phase != "choice":
                    raise PracticeConflict("A choice is not available at this stage")
                attempt = choose(lesson, attempt, command.choice_id)
            row.phase = attempt.phase
            row.answer = attempt.answer
            row.choice_id = attempt.choice_id
            row.outcome = attempt.outcome
        row.revision += 1

    def _can_transfer(self, session: Session, row: StandalonePracticeAttempt) -> bool:
        if (row.phase != "feedback" or self._domain(row).identity != V1.identity
                or self._lessons.get(V1.identity) != V1
                or self._lessons.get(RETAINED.identity) != RETAINED):
            return False
        table = StandalonePracticeAttempt
        seen = select(table.id).where(
            table.owner == row.owner, table.topic == row.topic,
            table.question_id == RETAINED.question_id,
        ).limit(1)
        return session.scalar(seen) is None

    def _view(self, session: Session, row: StandalonePracticeAttempt) -> dict[str, object]:
        attempt = self._domain(row)
        result = {
            **project(self._lessons.get(attempt.identity), attempt),
            "attempt_id": row.id,
            "revision": row.revision,
            "reviewed_before_answer": row.reviewed_before_answer,
        }
        if attempt.phase == "feedback" and result["status"] == "available":
            result["transfer_available"] = self._can_transfer(session, row)
        return result
