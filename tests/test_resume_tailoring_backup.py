from contextlib import closing
from hashlib import sha256
import json
import sqlite3
from zipfile import ZipFile

import pytest
from sqlalchemy import text

from offerpilot.backup_archive import _schema, stage_archive, workspace_files
from offerpilot.backup_export import export_archive
from offerpilot.db import init_database
from tests.test_memory_metadata_backup import pack

# Measured with init_database on bffb14a6, before the receipt model was registered.
_PRE_TAILORING_SCHEMA = "20c4cd1cbdc60095bbf84a5edf4ea33f7d541bf96060b144a4d460fcb2889565"


@pytest.mark.parametrize("era", ["previous", "current", "altered"])
def test_tailoring_backup_and_additive_startup_preserve_data(tmp_path, era):
    live = tmp_path / "live"
    sessions = init_database(live / "data.db")
    with sessions.begin() as db:
        db.execute(text("INSERT INTO resumes(id,title) VALUES (1,'Source'), (2,'Tailored')"))
        db.execute(text("INSERT INTO resume_tailoring_receipts VALUES ('key','digest',2,'saved')"))
    sessions.kw["bind"].dispose()
    archive = tmp_path / "backup.zip"
    archive.write_bytes(export_archive(live, "{}"))
    extracted = tmp_path / "snapshot"
    with ZipFile(archive) as zipped:
        zipped.extractall(extracted)
    with closing(sqlite3.connect(extracted / "data.db")) as db:
        if era == "previous":
            db.execute("DROP TABLE interview_practice_origins")
            db.execute("DELETE FROM schema_migrations WHERE version=\'0048_submission_practice_origin\'")
            db.execute("DROP TABLE application_submission_plans")
            db.execute("DELETE FROM schema_migrations WHERE version='0047_application_submission_plans'")
            db.execute("DROP TABLE resume_tailoring_receipts")
            db.execute("DELETE FROM schema_migrations WHERE version='0046_resume_tailoring_receipts'")
            assert sha256(json.dumps(_schema(db)).encode()).hexdigest() == _PRE_TAILORING_SCHEMA
        if era == "altered":
            db.execute("ALTER TABLE resume_tailoring_receipts ADD COLUMN body TEXT")
        db.commit()
    pack(extracted, archive)
    before = workspace_files(live)
    stage = tmp_path / "stage"
    if era == "altered":
        with pytest.raises(ValueError, match="archive_schema_mismatch"):
            stage_archive(archive, stage, live / "data.db")
        assert not stage.exists() and workspace_files(live) == before
        return
    result = stage_archive(archive, stage, live / "data.db")
    assert workspace_files(live) == before
    assert result["schema_upgrade"] == ("resume_tailoring_v1+submission_plans_v1+submission_practice_origin_v1" if era == "previous" else None)
    for root in (stage, extracted):
        sessions = init_database(root / "data.db")
        try:
            with sessions() as db:
                assert db.execute(text("SELECT title FROM resumes ORDER BY id")).all() == [
                    ("Source",), ("Tailored",),
                ]
                assert db.scalar(text("SELECT count(*) FROM schema_migrations "
                                      "WHERE version='0046_resume_tailoring_receipts'")) == 1
                assert db.scalar(text("SELECT count(*) FROM resume_tailoring_receipts")) == int(era == "current")
                assert not db.execute(text("PRAGMA foreign_key_check")).all()
        finally:
            sessions.kw["bind"].dispose()
