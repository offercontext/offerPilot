"""Versioned lesson projection. Options and feedback are separate reveal steps."""

from __future__ import annotations

from dataclasses import dataclass, replace
from types import MappingProxyType
from typing import Literal

Phase = Literal["prompt", "choice", "feedback"]
Outcome = Literal["supported", "contradicted", "abstain"]


@dataclass(frozen=True)
class Choice:
    id: str
    label: str
    reason: str
    next_step: str


@dataclass(frozen=True)
class Lesson:
    id: str
    version: int
    rubric: str
    question_id: str
    source_ref: str
    prompt: str
    choice_prompt: str
    choices: tuple[Choice, ...]
    supported: str

    @property
    def identity(self) -> tuple[str, int, str, str]:
        return self.id, self.version, self.rubric, self.question_id


@dataclass(frozen=True)
class Attempt:
    identity: tuple[str, int, str, str]
    phase: Phase = "prompt"
    answer: str | None = None
    choice_id: str | None = None
    outcome: Outcome | None = None


# Snapshot of the expiry scenario from the v1 training pool. Historical
# attempts must not follow edits to the Plan-scoped pool.
V1 = Lesson(
    id='idempotency-retry',
    version=1,
    rubric='idempotency_retry.v1',
    question_id='expired_receipt.v1',
    source_ref='13227d3b099ff13b054f9f7a71512d27a7d01041:docs/learn/examples/README.md',
    prompt='接口只承诺在 24 小时内按幂等键去重。48 小时后客户端重试，旧回执已经清理，原业务可能已成功，业务层没有另外的唯一约束。此时怎样处理才不会把未知结果误当成安全重试？请说明需要核对的事实和保证范围。',
    choice_prompt='去重只承诺 24 小时；48 小时后回执已清理，原业务可能已成功，业务层无另外的唯一约束。现在应如何恢复？',
    choices=(
        Choice(
            id='new_key_guarantees',
            label='换新键提交，就能保证原业务不会重复。',
            reason='换键不能消除原业务可能已成功的事实',
            next_step='先核对原业务结果，再说明什么时候才能建立新的业务操作',
        ),
        Choice(
            id='reconcile_business_outcome',
            label='停止盲重试，先通过业务事实或人工核对确认原操作结果，再决定恢复步骤。',
            reason='题设去重保证已过期，需要业务事实核对而非假定可安全重试',
            next_step='明确哪些业务事实可确认原操作结果，以及仍无法确认时如何交由人工核对',
        ),
        Choice(
            id='same_key_guarantees',
            label='继续使用原键，就仍保证不会重复执行。',
            reason='原键的24小时去重保证不能覆盖48小时后的请求',
            next_step='指出保证的时间边界，说明没有回执时还需哪些业务证据',
        ),
        Choice(
            id='uncertain',
            label='我还不确定',
            reason='你选择了不确定，尚不判断方案是否符合本题规则。',
            next_step='先核对 24 小时去重承诺，再想想过期后怎样核对原操作的业务结果。',
        ),
    ),
    supported='reconcile_business_outcome',
)
LESSONS = MappingProxyType({V1.identity: V1})


def save_first_answer(attempt: Attempt, answer: str) -> Attempt:
    if attempt.phase != "prompt" or attempt.answer is not None:
        raise ValueError("first answer is already locked")
    if not answer.strip() or len(answer.encode("utf-8")) > 8_000:
        raise ValueError("invalid first answer")
    return replace(attempt, phase="choice", answer=answer)


def choose(lesson: Lesson, attempt: Attempt, choice_id: str) -> Attempt:
    if lesson.identity != attempt.identity or attempt.phase != "choice" or attempt.answer is None:
        raise ValueError("choice is not available for this attempt")
    if not any(option.id == choice_id for option in lesson.choices):
        raise ValueError("unknown choice")
    outcome: Outcome
    if choice_id == "uncertain":
        outcome = "abstain"
    else:
        outcome = "supported" if choice_id == lesson.supported else "contradicted"
    return replace(attempt, phase="feedback", choice_id=choice_id, outcome=outcome)


def project(lesson: Lesson | None, attempt: Attempt) -> dict[str, object]:
    """An incomplete attempt cannot leak a downstream stage through readback."""
    if lesson is None or lesson.identity != attempt.identity:
        return {
            "status": "version_unavailable", "phase": attempt.phase,
            "answer": attempt.answer, "choice_id": attempt.choice_id, "outcome": attempt.outcome,
        }
    result: dict[str, object] = {
        "status": "available", "phase": attempt.phase, "prompt": lesson.prompt,
        "identity": lesson.identity, "source_ref": lesson.source_ref,
    }
    if attempt.phase != "prompt":
        result.update(
            answer=attempt.answer, choice_prompt=lesson.choice_prompt,
            choices=[{"id": option.id, "label": option.label} for option in lesson.choices],
        )
    if attempt.phase == "feedback":
        selected = next(option for option in lesson.choices if option.id == attempt.choice_id)
        result.update(
            choice_id=selected.id, outcome=attempt.outcome, reason=selected.reason,
            next_step=selected.next_step, text_assessment="not_evaluated",
        )
    return result
