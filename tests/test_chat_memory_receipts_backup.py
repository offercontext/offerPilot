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
from sqlalchemy.exc import IntegrityError

from offerpilot import backup_restore as restore
from offerpilot.backup_archive import _schema, stage_archive, workspace_files
from offerpilot.backup_export import export_archive
from offerpilot.db import init_database
from tests.test_backup_install import cold
from tests.test_memory_metadata_backup import pack

# Independently generated before this change from the preceding tree 9251d81d.
_PRE_RECEIPT_SCHEMA = "02c883f37410dbd13e2e677dd78d83ad3bdc2f8dcc335fd8545bb5e464d23e47"
_RECEIPT = json.dumps({
    "refs": [{"id": "22222222-2222-4222-8222-222222222222", "version": 2}],
    "budget_omitted": 1,
    "irrelevant": 3,
    "opted_out": False,
    "unavailable": False,
}, sort_keys=True)


def _seed(root: Path) -> None:
    sessions = init_database(root / "data.db")
    with sessions.begin() as db:
        db.execute(text("INSERT INTO conversations(id,title) VALUES (1,'Synthetic chat')"))
        db.execute(text(
            "INSERT INTO chat_messages(id,conversation_id,role,content) "
            "VALUES (1,1,'assistant','Synthetic answer')"
        ))
        db.execute(text(
            "INSERT INTO chat_memory_receipts(message_id,receipt_json) VALUES (1,:receipt)"
        ), {"receipt": _RECEIPT})
    sessions.kw["bind"].dispose()


@pytest.mark.parametrize("delete", ["chat_messages", "conversations"])
def test_memory_receipts_follow_message_lifetime_and_reject_orphans(tmp_path: Path, delete: str):
    root = tmp_path / "live"
    _seed(root)
    sessions = init_database(root / "data.db")
    with sessions() as db:
        assert [row[1] for row in db.execute(text(
            "PRAGMA table_info(chat_memory_receipts)"
        ))] == ["message_id", "receipt_json"]
        assert db.scalar(text(
            "SELECT count(*) FROM schema_migrations WHERE version='0044_chat_memory_receipts'"
        )) == 1
    with pytest.raises(IntegrityError), sessions.begin() as db:
        db.execute(text(
            "INSERT INTO chat_memory_receipts(message_id,receipt_json) VALUES (999,:receipt)"
        ), {"receipt": _RECEIPT})
    with pytest.raises(IntegrityError), sessions.begin() as db:
        db.execute(text(
            "INSERT INTO chat_memory_receipts(message_id,receipt_json) VALUES (1,:receipt)"
        ), {"receipt": _RECEIPT})
    with pytest.raises(IntegrityError), sessions.begin() as db:
        db.execute(text("UPDATE chat_memory_receipts SET receipt_json=NULL WHERE message_id=1"))
    with sessions.begin() as db:
        db.execute(text(f"DELETE FROM {delete} WHERE id=1"))
        assert db.scalar(text("SELECT count(*) FROM chat_memory_receipts")) == 0
        assert not db.execute(text("PRAGMA foreign_key_check")).all()
    sessions.kw["bind"].dispose()


def test_memory_receipts_upgrade_preserves_old_messages_and_is_idempotent(tmp_path: Path):
    root = tmp_path / "live"
    _seed(root)
    with closing(sqlite3.connect(root / "data.db")) as db:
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
        db.commit()
        assert sha256(json.dumps(_schema(db)).encode()).hexdigest() == _PRE_RECEIPT_SCHEMA
    for _ in range(2):
        sessions = init_database(root / "data.db")
        with sessions() as db:
            assert db.execute(text("SELECT id,content FROM chat_messages")).all() == [
                (1, "Synthetic answer"),
            ]
            assert db.scalar(text("SELECT count(*) FROM chat_memory_receipts")) == 0
            assert db.scalar(text(
                "SELECT count(*) FROM schema_migrations WHERE version='0044_chat_memory_receipts'"
            )) == 1
            assert not db.execute(text("PRAGMA foreign_key_check")).all()
        sessions.kw["bind"].dispose()


@pytest.mark.parametrize(("old", "tamper"), [(False, False), (True, False), (False, True)])
def test_memory_receipts_backup_roundtrip_and_predecessor_cold_restore(
    tmp_path: Path, old: bool, tamper: bool,
):
    source = tmp_path / "source"
    _seed(source)
    archive = tmp_path / "backup.zip"
    archive.write_bytes(export_archive(source, '{}'))
    if old:
        extracted = tmp_path / "old"
        with ZipFile(archive) as zipped:
            zipped.extractall(extracted)  # Archive was exported from this test's own workspace.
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
            db.commit()
            assert sha256(json.dumps(_schema(db)).encode()).hexdigest() == _PRE_RECEIPT_SCHEMA
        pack(extracted, archive)
    target = tmp_path / "target"
    initialized = subprocess.run([
        sys.executable, "-c", "from pathlib import Path; from offerpilot.db import init_database; "
        "import sys; init_database(Path(sys.argv[1])).kw['bind'].dispose()", str(target / "data.db"),
    ], capture_output=True, text=True, timeout=120)
    assert initialized.returncode == 0, initialized.stderr
    before, archive_bytes = workspace_files(target), archive.read_bytes()
    candidate = restore.prepare(target, archive)
    assert candidate["schema_upgrade"] == ("chat_memory_receipts_v1+memory_sources_v1+resume_tailoring_v1+submission_plans_v1+submission_practice_origin_v1" if old else None)
    assert workspace_files(target) == before and archive.read_bytes() == archive_bytes
    restore.confirm(target, candidate["id"], candidate["sha256"], "REPLACE WORKSPACE")
    if tamper:
        staged, _, _ = restore.operation_paths(target, candidate)
        with closing(sqlite3.connect(staged / "data.db")) as db:
            db.execute("UPDATE chat_memory_receipts SET receipt_json='{}'")
            db.commit()
        assert cold(target).returncode != 0
        assert restore.status(target)["state"] == "failed"
        assert workspace_files(target) == before and archive.read_bytes() == archive_bytes
        return
    installed = cold(target)
    assert installed.returncode == 0, installed.stderr
    assert restore.status(target)["state"] == "completed"
    assert archive.read_bytes() == archive_bytes
    with closing(sqlite3.connect(target / "data.db")) as db:
        assert db.execute("SELECT id,content FROM chat_messages").fetchall() == [
            (1, "Synthetic answer"),
        ]
        assert db.execute("SELECT message_id,receipt_json FROM chat_memory_receipts").fetchall() == (
            [] if old else [(1, _RECEIPT)]
        )
        assert not db.execute("PRAGMA foreign_key_check").fetchall()


@pytest.mark.parametrize("alter", [
    "ALTER TABLE chat_memory_receipts ADD COLUMN content TEXT",
    "DROP TABLE standalone_practice_receipts",
    "DROP TABLE confirmed_memory_version_metadata",
])
def test_memory_receipts_backup_rejects_altered_schema_and_non_suffix_missing_features(
    tmp_path: Path, alter: str,
):
    source = tmp_path / "source"
    _seed(source)
    archive = tmp_path / "backup.zip"
    archive.write_bytes(export_archive(source, '{}'))
    extracted = tmp_path / "altered"
    with ZipFile(archive) as zipped:
        zipped.extractall(extracted)
    with closing(sqlite3.connect(extracted / "data.db")) as db:
        db.execute(alter)
        db.commit()
    pack(extracted, archive)
    before, archive_bytes = workspace_files(source), archive.read_bytes()
    stage = tmp_path / "stage"
    with pytest.raises(ValueError, match="archive_schema_mismatch"):
        stage_archive(archive, stage, source / "data.db")
    assert not stage.exists()
    assert workspace_files(source) == before and archive.read_bytes() == archive_bytes


def test_memory_receipts_backup_rejects_orphaned_receipt_without_touching_source(tmp_path: Path):
    source = tmp_path / "source"
    _seed(source)
    archive = tmp_path / "backup.zip"
    archive.write_bytes(export_archive(source, '{}'))
    extracted = tmp_path / "orphan"
    with ZipFile(archive) as zipped:
        zipped.extractall(extracted)
    with closing(sqlite3.connect(extracted / "data.db")) as db:
        db.execute("UPDATE chat_memory_receipts SET message_id=999")
        db.commit()
    pack(extracted, archive)
    before, archive_bytes = workspace_files(source), archive.read_bytes()
    stage = tmp_path / "stage"
    with pytest.raises(ValueError, match="archive_database_integrity"):
        stage_archive(archive, stage, source / "data.db")
    assert not stage.exists()
    assert workspace_files(source) == before and archive.read_bytes() == archive_bytes
