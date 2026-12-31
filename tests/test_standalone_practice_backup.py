from __future__ import annotations

import json
import sqlite3
import subprocess
import sys
from contextlib import closing
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile

import pytest
from sqlalchemy import text

from offerpilot import backup_restore as restore
from offerpilot.backup_archive import _schema, stage_archive, workspace_files
from offerpilot.backup_export import export_archive
from offerpilot.db import init_database
from offerpilot.standalone_practice.repository import Choose, PracticeRepository, SaveAnswer, Start, Transfer
from tests.test_backup_install import cold
from tests.test_memory_metadata_backup import pack

_PRE_PRACTICE_SCHEMA = "04ebc324a76dd834fe2481e8da67c522aac2f7ece78d3828dea0975071f5c501"
_ANSWER = "  保留原句：先去核对业务回执。\r\n"


@pytest.mark.parametrize(("old", "contrast"), [(False, False), (False, True), (True, False)])
def test_standalone_practice_backup_and_replay_after_cold_restore(tmp_path: Path, old: bool, contrast: bool):
    source = tmp_path / "source"
    session = init_database(source / "data.db")
    with session.begin() as db:
        db.execute(text("INSERT INTO schema_migrations VALUES ('test-marker', 'original', '2026-01-01')"))
    repo = PracticeRepository(session)
    first = repo.execute("workspace", key="synthetic-backup-start", command=Start())
    attempt_id = int(str(first.attempt["attempt_id"]))
    save = SaveAnswer(attempt_id, 0, _ANSWER)
    saved = repo.execute("workspace", key="synthetic-backup-answer", command=save)
    if contrast:
        repo.execute("workspace", key="synthetic-backup-choose", command=Choose(attempt_id, 1, "uncertain"))
        new = repo.execute("workspace", key="synthetic-backup-transfer", command=Transfer(attempt_id, 2))
        contrast_id = int(str(new.attempt["attempt_id"]))
        save = SaveAnswer(contrast_id, 0, _ANSWER)
        saved = repo.execute("workspace", key="synthetic-backup-contrast-answer", command=save)
    session.kw["bind"].dispose()

    archive = tmp_path / "backup.zip"
    archive.write_bytes(export_archive(source, '{}'))
    if old:
        extracted = tmp_path / "before-practice"
        with ZipFile(archive) as zipped:
            zipped.extractall(extracted)  # This fixture was exported just above.
        with closing(sqlite3.connect(extracted / "data.db")) as db:
            db.execute("DROP TABLE interview_practice_origins")
            db.execute("DELETE FROM schema_migrations WHERE version=\'0048_submission_practice_origin\'")
            db.execute("DROP TABLE application_submission_plans")
            db.execute("DELETE FROM schema_migrations WHERE version='0047_application_submission_plans'")
            db.execute("DROP TABLE resume_tailoring_receipts")
            db.execute("DELETE FROM schema_migrations WHERE version='0046_resume_tailoring_receipts'")
            db.execute("DROP TABLE confirmed_memory_version_sources")
            db.execute("DELETE FROM schema_migrations WHERE version='0045_confirmed_memory_sources'")
            db.execute("DROP TABLE chat_memory_receipts")
            db.execute("DELETE FROM schema_migrations WHERE version='0044_chat_memory_receipts'")
            db.execute("DROP TABLE standalone_practice_receipts")
            db.execute("DROP TABLE standalone_practice_attempts")
            db.execute("DELETE FROM schema_migrations WHERE version='0043_standalone_practice'")
            db.commit()
            # DDL digest from the exact preceding master tree 764c1005.
            assert sha256(json.dumps(_schema(db)).encode()).hexdigest() == _PRE_PRACTICE_SCHEMA
        pack(extracted, archive)

    target = tmp_path / "live"
    code = (
        "from pathlib import Path; from offerpilot.db import init_database; import sys;"
        "init_database(Path(sys.argv[1])).kw['bind'].dispose()"
    )
    subprocess.run([sys.executable, "-c", code, str(target / "data.db")], check=True, timeout=120)
    before = workspace_files(target)
    archive_bytes = archive.read_bytes()
    candidate = restore.prepare(target, archive)
    assert candidate["schema_upgrade"] == (
        "standalone_practice_v1+chat_memory_receipts_v1+memory_sources_v1+resume_tailoring_v1+submission_plans_v1+submission_practice_origin_v1" if old else None
    )
    assert workspace_files(target) == before
    restore.confirm(target, candidate["id"], candidate["sha256"], "REPLACE WORKSPACE")
    installed = cold(target)
    assert installed.returncode == 0, installed.stderr
    assert restore.status(target)["state"] == "completed"
    assert archive.read_bytes() == archive_bytes

    sessions = init_database(target / "data.db")
    restored = PracticeRepository(sessions)
    with sessions() as db:
        assert db.scalar(text(
            "SELECT description FROM schema_migrations WHERE version='test-marker'",
        )) == "original"
        count = db.scalar(text("SELECT count(*) FROM standalone_practice_receipts"))
        assert count == (0 if old else 5 if contrast else 2)
        assert not db.execute(text("PRAGMA foreign_key_check")).fetchall()
    if old:
        assert restored.get("workspace") is None
    else:
        assert restored.get("workspace") == saved.attempt
        key = "synthetic-backup-contrast-answer" if contrast else "synthetic-backup-answer"
        replayed = restored.execute("workspace", key=key, command=save)
        if contrast:
            assert replayed.attempt["identity"][-1] == "retry_timeout.v1"
            old_attempt = restored.execute("workspace", key="synthetic-backup-start", command=Start())
            assert not old_attempt.is_current and old_attempt.attempt["answer"] == _ANSWER
        assert replayed.replayed and replayed.attempt["answer"] == _ANSWER
        assert replayed.attempt["phase"] == "choice" and "outcome" not in replayed.attempt
    sessions.kw["bind"].dispose()


@pytest.mark.parametrize("alter", [
    "DROP TABLE standalone_practice_receipts",
    "ALTER TABLE standalone_practice_attempts ADD COLUMN unexpected TEXT",
    "DROP TABLE application_strategy_receipts",
])
def test_standalone_practice_backup_rejects_partial_schema(tmp_path: Path, alter: str):
    live = tmp_path / "live"
    init_database(live / "data.db").kw["bind"].dispose()
    before = workspace_files(live)
    archive = tmp_path / "fixture.zip"
    archive.write_bytes(export_archive(live, '{}'))
    extracted = tmp_path / "altered"
    with ZipFile(archive) as zipped:
        zipped.extractall(extracted)
    with closing(sqlite3.connect(extracted / "data.db")) as db:
        db.execute(alter)
        db.commit()
    pack(extracted, archive)
    staged = tmp_path / "staged"
    with pytest.raises(ValueError, match="archive_schema_mismatch"):
        stage_archive(archive, staged, live / "data.db")
    assert not staged.exists() and workspace_files(live) == before
