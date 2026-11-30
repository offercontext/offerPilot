from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from threading import Barrier

import pytest
from sqlalchemy import create_engine, event, func, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from offerpilot.standalone_practice.lesson import V1
from offerpilot.standalone_practice.models import StandalonePracticeAttempt, StandalonePracticeReceipt
from offerpilot.standalone_practice.repository import (
    Choose,
    PracticeConflict,
    PracticeRepository,
    Retest,
    ReviewLesson,
    SaveAnswer,
    Start,
    Transfer,
)

_OWNER = "workspace-a"
_ANSWER = "  先核对原记录\n"


def _key(n: int) -> str:
    return f"test-practice-key-{n}"


@pytest.fixture
def engine(tmp_path: Path) -> Iterator[Engine]:
    engine = create_engine(f"sqlite:///{tmp_path / 'practice.sqlite3'}")

    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, _record):
        connection.execute("PRAGMA foreign_keys=ON")

    StandalonePracticeAttempt.__table__.create(engine)
    StandalonePracticeReceipt.__table__.create(engine)
    yield engine
    engine.dispose()


def _counts(engine: Engine) -> tuple[int, int]:
    with Session(engine) as session:
        return (
            session.scalar(select(func.count()).select_from(StandalonePracticeAttempt)) or 0,
            session.scalar(select(func.count()).select_from(StandalonePracticeReceipt)) or 0,
        )


def test_atomic_progress_recovers_same_write_and_keeps_original_answer(engine: Engine) -> None:
    factory = sessionmaker(engine)
    repo = PracticeRepository(factory)
    assert repo.get(_OWNER) is None
    assert _counts(engine) == (0, 0)
    start = repo.execute(_OWNER, key=_key(1), command=Start())
    attempt_id = int(str(start.attempt["attempt_id"]))
    assert "choices" not in start.attempt
    with pytest.raises(PracticeConflict):
        repo.execute(_OWNER, key=_key(2), command=Choose(attempt_id, 0, "uncertain"))
    marked = repo.execute(_OWNER, key=_key(2), command=ReviewLesson(attempt_id, 0))
    assert marked.attempt["reviewed_before_answer"] is True
    save = SaveAnswer(attempt_id, 1, _ANSWER)
    with pytest.raises(PracticeConflict):
        repo.execute("workspace-b", key=_key(3), command=save)

    # Drop the successful response and open a new session factory as on restart.
    repo.execute(_OWNER, key=_key(3), command=save)
    repo = PracticeRepository(sessionmaker(engine))
    retry = repo.execute(_OWNER, key=_key(3), command=save)
    assert retry.replayed and retry.is_current
    assert retry.attempt == repo.get(_OWNER)
    assert retry.attempt["answer"] == _ANSWER
    assert retry.attempt["phase"] == "choice"
    assert "outcome" not in retry.attempt and "reason" not in retry.attempt

    with pytest.raises(PracticeConflict, match="different input"):
        repo.execute(_OWNER, key=_key(3), command=replace(save, answer=_ANSWER.strip()))
    with pytest.raises(PracticeConflict, match="revision"):
        repo.execute(_OWNER, key=_key(4), command=save)
    assert _counts(engine) == (1, 3)

    finished = repo.execute(_OWNER, key=_key(4), command=Choose(attempt_id, 2, "uncertain"))
    assert finished.attempt["outcome"] == "abstain"
    assert finished.attempt["text_assessment"] == "not_evaluated"
    retest = repo.execute(_OWNER, key=_key(5), command=Retest(attempt_id, 3))
    assert retest.attempt["attempt_id"] != attempt_id
    assert retest.attempt["phase"] == "prompt"
    assert retest.attempt["prompt"] == start.attempt["prompt"]
    assert retest.attempt["reviewed_before_answer"] is False
    assert "answer" not in retest.attempt
    assert repo.execute(_OWNER, key=_key(5), command=Retest(attempt_id, 3)).attempt == retest.attempt
    old = repo.execute(_OWNER, key=_key(1), command=Start())
    assert old.replayed and not old.is_current and old.attempt["attempt_id"] == attempt_id
    assert repo.get(_OWNER) == retest.attempt
    assert repo.get("workspace-b") is None
    assert _counts(engine) == (2, 5)
    with engine.connect() as connection:
        for owner, topic, key, ref, fingerprint in connection.execute(
            text("SELECT * FROM standalone_practice_receipts")
        ):
            assert (owner, topic) == (_OWNER, V1.id)
            assert type(ref) is int
            assert len(key) == len(fingerprint) == 64
            assert "test-practice-key" not in key and _ANSWER not in fingerprint


def test_concurrent_start_with_same_key_replays_and_new_key_conflicts(engine: Engine) -> None:
    repo = PracticeRepository(sessionmaker(engine))
    barrier = Barrier(2)

    def write(n: int) -> tuple[bool, object]:
        barrier.wait(timeout=5)
        try:
            result = repo.execute(_OWNER, key=_key(n), command=Start())
            return result.replayed, result.attempt["attempt_id"]
        except PracticeConflict:
            return False, "conflict"

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(write, (1, 1)))
    assert {replayed for replayed, _ in results} == {False, True}
    assert results[0][1] == results[1][1]
    with pytest.raises(PracticeConflict, match="already started"):
        repo.execute(_OWNER, key=_key(2), command=Start())
    assert _counts(engine) == (1, 1)


def test_competing_answers_cannot_both_commit(engine: Engine) -> None:
    repo = PracticeRepository(sessionmaker(engine))
    attempt = repo.execute(_OWNER, key=_key(1), command=Start())
    attempt_id = int(str(attempt.attempt["attempt_id"]))
    barrier = Barrier(2)

    def write(n: int) -> str | None:
        phrase = f"answer {n}"
        barrier.wait(timeout=5)
        try:
            repo.execute(_OWNER, key=_key(n), command=SaveAnswer(attempt_id, 0, phrase))
        except PracticeConflict:
            return None
        return phrase

    with ThreadPoolExecutor(max_workers=2) as pool:
        winners = [phrase for phrase in pool.map(write, (2, 3)) if phrase is not None]
    assert len(winners) == 1
    state = repo.get(_OWNER)
    assert state is not None and state["answer"] == winners[0]
    assert _counts(engine) == (1, 2)


def test_receipt_insert_failure_rolls_back_attempt_first_answer(engine: Engine) -> None:
    repo = PracticeRepository(sessionmaker(engine))
    start = repo.execute(_OWNER, key=_key(1), command=Start())
    command = SaveAnswer(int(str(start.attempt["attempt_id"])), 0, _ANSWER)

    def fail_receipt(_conn, _cursor, sql, _params, _context, _many):
        if sql.startswith("INSERT INTO standalone_practice_receipts"):
            raise RuntimeError("simulated commit failure")

    event.listen(engine, "before_cursor_execute", fail_receipt)
    try:
        with pytest.raises(RuntimeError, match="simulated"):
            repo.execute(_OWNER, key=_key(2), command=command)
    finally:
        event.remove(engine, "before_cursor_execute", fail_receipt)
    assert repo.get(_OWNER) == start.attempt
    assert _counts(engine) == (1, 1)
    assert not repo.execute(_OWNER, key=_key(2), command=command).replayed


def test_missing_version_preserves_first_answer_and_never_uses_new_rubric(engine: Engine) -> None:
    factory = sessionmaker(engine)
    repo = PracticeRepository(factory)
    start = repo.execute(_OWNER, key=_key(1), command=Start())
    attempt_id = int(str(start.attempt["attempt_id"]))
    repo.execute(_OWNER, key=_key(2), command=SaveAnswer(attempt_id, 0, _ANSWER))
    new_lesson = replace(V1, version=2, prompt="New context", supported="same_key_guarantees")
    upgraded = PracticeRepository(factory, default=new_lesson, lessons={
        new_lesson.identity: new_lesson,
    })
    old = upgraded.get(_OWNER)
    assert old is not None and old["status"] == "version_unavailable"
    assert old["answer"] == _ANSWER
    assert "choices" not in old and "outcome" in old and old["outcome"] is None
    with pytest.raises(PracticeConflict, match="unavailable"):
        upgraded.execute(_OWNER, key=_key(3), command=Choose(attempt_id, 1, V1.supported))
    assert _counts(engine) == (1, 2)


def test_competing_transfer_and_retest_only_create_one_attempt(engine: Engine) -> None:
    repo = PracticeRepository(sessionmaker(engine))
    started = repo.execute(_OWNER, key=_key(1), command=Start())
    attempt_id = int(str(started.attempt["attempt_id"]))
    repo.execute(_OWNER, key=_key(2), command=SaveAnswer(attempt_id, 0, _ANSWER))
    repo.execute(_OWNER, key=_key(3), command=Choose(attempt_id, 1, "uncertain"))
    with pytest.raises(PracticeConflict):
        repo.execute("workspace-b", key=_key(4), command=Transfer(attempt_id, 2))

    barrier = Barrier(2)

    def compete(i: int) -> object:
        command = Transfer(attempt_id, 2) if i == 4 else Retest(attempt_id, 2)
        barrier.wait(timeout=5)
        try:
            return repo.execute(_OWNER, key=_key(i), command=command).attempt["attempt_id"]
        except PracticeConflict:
            return None

    with ThreadPoolExecutor(max_workers=2) as pool:
        winners = [item for item in pool.map(compete, (4, 5)) if item is not None]
    active = repo.get(_OWNER)
    assert active is not None and winners == [active["attempt_id"]]
    assert _counts(engine) == (2, 4)


def test_comparison_requires_the_exact_transfer_receipt(engine: Engine) -> None:
    from hashlib import sha256

    repo = PracticeRepository(sessionmaker(engine))
    a = repo.execute(_OWNER, key=_key(1), command=Start()).attempt
    aid = int(str(a["attempt_id"]))
    repo.execute(_OWNER, key=_key(2), command=SaveAnswer(aid, 0, "not the transfer source"))
    repo.execute(_OWNER, key=_key(3), command=Choose(aid, 1, "uncertain"))
    b = repo.execute(_OWNER, key=_key(4), command=Retest(aid, 2)).attempt
    bid = int(str(b["attempt_id"]))
    repo.execute(_OWNER, key=_key(5), command=SaveAnswer(bid, 0, _ANSWER))
    repo.execute(_OWNER, key=_key(6), command=Choose(bid, 1, "reconcile_business_outcome"))
    c = repo.execute(_OWNER, key=_key(7), command=Transfer(bid, 2)).attempt
    cid = int(str(c["attempt_id"]))
    repo.execute(_OWNER, key=_key(8), command=SaveAnswer(cid, 0, "retained answer"))
    repo.execute(_OWNER, key=_key(9), command=Choose(cid, 1, "query_same_key"))
    assert repo.read_snapshot("workspace-b") == {"attempt": None}
    snapshot = repo.read_snapshot(_OWNER)
    assert snapshot["comparison"] == {"previous": {
        "answer": _ANSWER,
        "selected": V1.choices[1].label,
        "outcome": "supported",
    }}
    assert repo.read_snapshot(_OWNER) == snapshot
    assert _counts(engine) == (3, 9)

    # Encoding saved by #95; do not derive the test oracle from the implementation.
    digest = sha256(_key(7).encode()).hexdigest()
    pinned = sha256(('{"input":{"attempt_id":%d,"revision":2},"kind":"transfer.v1"}' % bid).encode()).hexdigest()
    with engine.begin() as db:
        assert db.scalar(text("SELECT fingerprint FROM standalone_practice_receipts WHERE key_digest=:k"),
                         {"k": digest}) == pinned
        db.execute(text("DELETE FROM standalone_practice_receipts WHERE key_digest=:k"), {"k": digest})
    assert repo.read_snapshot(_OWNER) == {"attempt": snapshot["attempt"]}
    assert _counts(engine) == (3, 8)
