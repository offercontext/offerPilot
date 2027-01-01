from contextlib import closing
from hashlib import sha256
import json
import sqlite3
from zipfile import ZipFile

from fastapi.testclient import TestClient
import pytest

from offerpilot.api import create_app
from offerpilot.backup_archive import _schema, stage_archive, workspace_files
from offerpilot.backup_export import export_archive
from tests.test_memory_metadata_backup import pack
from tests.test_submission_plan import confirm, select_plan, snapshots, sources

# Measured on a new 54318c53 workspace before adding the selection table.
_V4_SCHEMA = "44a852275bd4c418c67db625fd64b86b82942628ee14614d75ffd22cc821ff47"


@pytest.mark.parametrize("era", ["previous", "current", "tampered"])
def test_archives_survive_upgrade_and_confirmation_replays_only_after_restoring_its_plan(tmp_path, era):
    live = tmp_path / "live"
    with TestClient(create_app(data_dir=live)) as client:
        url, app_id, rid, _ = sources(client)
        _, plan = select_plan(client, url, rid)
        command = confirm(plan)
        receipt = client.post(url + "/confirm", json=command).json()
        before = snapshots(client, app_id)
    archive = tmp_path / "backup.zip"
    archive.write_bytes(export_archive(live, "{}"))
    extracted = tmp_path / "extracted"
    with ZipFile(archive) as zipped:
        zipped.extractall(extracted)
    with closing(sqlite3.connect(extracted / "data.db")) as db:
        if era == "previous":
            db.execute("DROP TABLE interview_practice_origins")
            db.execute("DELETE FROM schema_migrations WHERE version=\'0048_submission_practice_origin\'")
            db.execute("DROP TABLE application_submission_plans")
            db.execute("DELETE FROM schema_migrations WHERE version='0047_application_submission_plans'")
            assert sha256(json.dumps(_schema(db)).encode()).hexdigest() == _V4_SCHEMA
        if era == "tampered":
            db.execute("ALTER TABLE application_submission_plans ADD COLUMN copy TEXT")
        db.commit()
    pack(extracted, archive)
    live_before = workspace_files(live)
    stage = tmp_path / "stage"
    if era == "tampered":
        with pytest.raises(ValueError, match="archive_schema_mismatch"):
            stage_archive(archive, stage, live / "data.db")
        assert not stage.exists() and workspace_files(live) == live_before
        return
    result = stage_archive(archive, stage, live / "data.db")
    assert result["schema_upgrade"] == ("submission_plans_v1+submission_practice_origin_v1" if era == "previous" else None)
    assert workspace_files(live) == live_before
    with TestClient(create_app(data_dir=stage)) as client:
        restored = client.get(url).json()
        history = snapshots(client, app_id)
        assert len(history) == 1 and history[0]["resume_snapshot"] == before[0]["resume_snapshot"]
        replay = client.post(url + "/confirm", json=command)
        if era == "previous":
            assert restored["selection"] is None and replay.status_code == 409
        else:
            assert restored["selection"]["snapshot_id"] == receipt["snapshot_id"]
            assert replay.status_code == 200 and replay.json() == receipt
        assert snapshots(client, app_id) == history
    with closing(sqlite3.connect(stage / "data.db")) as db:
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert db.execute("SELECT count(*) FROM schema_migrations "
                          "WHERE version='0047_application_submission_plans'").fetchone() == (1,)
