from __future__ import annotations

from sqlalchemy import CheckConstraint, ForeignKeyConstraint, String, Text, UniqueConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class PracticeBase(DeclarativeBase):
    """Staged metadata: activation must land together with backup compatibility."""


class StandalonePracticeAttempt(PracticeBase):
    __tablename__ = "standalone_practice_attempts"
    __table_args__ = (
        UniqueConstraint("owner", "topic", "id"),
        CheckConstraint(
            "(phase = 'prompt' AND answer IS NULL AND choice_id IS NULL AND outcome IS NULL) OR "
            "(phase = 'choice' AND answer IS NOT NULL AND choice_id IS NULL AND outcome IS NULL) OR "
            "(phase = 'feedback' AND answer IS NOT NULL AND choice_id IS NOT NULL AND "
            "outcome IS NOT NULL AND outcome IN ('supported', 'contradicted', 'abstain'))",
            name="ck_standalone_practice_phase",
        ),
        CheckConstraint(
            "revision = CASE phase WHEN 'prompt' THEN 0 WHEN 'choice' THEN 1 ELSE 2 END "
            "+ CASE WHEN reviewed_before_answer THEN 1 ELSE 0 END",
            name="ck_standalone_practice_revision",
        ),
        {"sqlite_autoincrement": True},
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    owner: Mapped[str] = mapped_column(String)
    topic: Mapped[str] = mapped_column(String)
    lesson_version: Mapped[int]
    rubric: Mapped[str] = mapped_column(String)
    question_id: Mapped[str] = mapped_column(String)
    phase: Mapped[str] = mapped_column(String)
    answer: Mapped[str | None] = mapped_column(Text)
    choice_id: Mapped[str | None] = mapped_column(String)
    outcome: Mapped[str | None] = mapped_column(String)
    reviewed_before_answer: Mapped[bool]
    revision: Mapped[int]


class StandalonePracticeReceipt(PracticeBase):
    """Only command fingerprints, not the key or text, accompany the attempt."""

    __tablename__ = "standalone_practice_receipts"
    __table_args__ = (
        ForeignKeyConstraint(
            ["owner", "topic", "attempt_id"],
            ["standalone_practice_attempts.owner", "standalone_practice_attempts.topic",
             "standalone_practice_attempts.id"],
            ondelete="CASCADE",
        ),
    )

    owner: Mapped[str] = mapped_column(String, primary_key=True)
    topic: Mapped[str] = mapped_column(String, primary_key=True)
    key_digest: Mapped[str] = mapped_column(String, primary_key=True)
    attempt_id: Mapped[int]
    fingerprint: Mapped[str] = mapped_column(String)
