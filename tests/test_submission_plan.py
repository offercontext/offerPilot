"""A job owns one current selection. Confirmation freezes a reviewed copy exactly once."""
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from sqlalchemy import text

from tests.test_resume_tailoring import save_jd

WHEN = "2025-06-01T11:30:00+08:00"


def sources(client, *, title="后台开发", status="pending", raw_only=False):
    job = client.post("/api/applications", json={
        "company_name": "星河", "position_name": "后端", "status": status,
    }).json()
    content = {"raw_text": "PRIVATE_UPLOAD"}
    if not raw_only:
        content.update({"projects": [{"name": "订单", "highlights": ["使用 Java 做对账"]}], "skills": ["Kafka"]})
    resume = client.post("/api/resumes", json={"title": title, "content_json": content}).json()
    jd = save_jd(client, job["id"])
    return f"/api/applications/{job['id']}/submission-plan", job["id"], resume["id"], jd


def preview(client, url, rid):
    res = client.get(url, params={"resume_id": rid})
    assert res.status_code == 200, res.text
    assert res.headers["cache-control"] == "no-store"
    assert "PRIVATE_UPLOAD" not in res.text
    return res.json()


def choose(source):
    candidate = source["candidate"]
    return {
        "resume_id": candidate["resume_id"], "jd_version_id": candidate["jd_version_id"],
        "review_hash": candidate["review_hash"], "idempotency_key": str(uuid4()), "confirmed": True,
    }


def select_plan(client, url, rid):
    request = choose(preview(client, url, rid))
    selected = client.post(url + "/select", json=request)
    assert selected.status_code == 201, selected.text
    current = client.get(url).json()
    assert current["selection"]["id"] == selected.json()["selection_id"]
    assert current["selection"]["state"] == "ready"
    return request, current


def confirm(plan, *, kit=False):
    return {
        "selection_id": plan["selection"]["id"], "review_hash": plan["candidate"]["review_hash"],
        "include_material": kit, "confirmed": True, "submitted_at": WHEN, "idempotency_key": str(uuid4()),
    }


def snapshots(client, app_id):
    return client.get(f"/api/applications/{app_id}/submission-snapshots").json()


def test_job_specific_selection_preserves_source_and_confirmation_is_atomic(app_client):
    client = app_client
    url, app_id, rid, jd = sources(client)
    other, other_id, other_rid, _ = sources(client)
    assert rid != other_rid and app_id != other_id
    before = client.get("/api/resumes").json()
    assert client.get(url).json()["selection"] is None
    request, plan = select_plan(client, url, rid)
    assert plan["candidate"]["resume_id"] == rid
    assert plan["candidate"]["jd_version_id"] == jd
    assert client.get(other).json()["selection"] is None
    assert client.post(url + "/select", json=request).status_code == 200
    assert client.post(other + "/select", json=request).status_code == 409
    assert snapshots(client, app_id) == []
    assert client.get(f"/api/applications/{app_id}").json()["status"] == "pending"
    command = confirm(plan)
    assert client.post(other + "/confirm", json=command).status_code == 409
    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(lambda _: client.post(url + "/confirm", json=command), range(2)))
    assert sorted(r.status_code for r in replies) == [200, 201]
    assert replies[0].json() == replies[1].json()
    archived, = snapshots(client, app_id)
    assert archived["id"] == replies[0].json()["snapshot_id"]
    assert archived["resume_id"] == rid and archived["jd_version_id"] == jd
    assert archived["resume_snapshot"]["skills"] == ["Kafka"]
    assert archived["source_states"]["resume"] == "current"
    assert "PRIVATE_UPLOAD" not in str(archived)
    assert archived["submitted_at"].startswith("2025-06-01T03:30")
    assert client.get(f"/api/applications/{app_id}").json()["status"] == "applied"
    assert client.get("/api/resumes").json() == before
    assert client.get(url).json()["selection"]["state"] == "archived"
    assert client.post(url + "/confirm", json={**command, "idempotency_key": str(uuid4())}).status_code == 409
    assert client.post(url + "/confirm", json={**command, "include_material": True}).status_code == 409
    client.patch(f"/api/resumes/{rid}", json={"title": "已改名", "content_json": {"skills": ["Go"]}})
    save_jd(client, app_id, jd)
    assert client.post(url + "/confirm", json=command).json() == replies[0].json()
    history, = snapshots(client, app_id)
    assert history["resume_title"] == "后台开发"
    assert history["resume_snapshot"] == archived["resume_snapshot"]
    assert history["source_states"]["resume"] == history["source_states"]["jd"] == "changed"
    assert snapshots(client, other_id) == []


def test_rechecks_at_selection_and_confirmation_and_never_reverts_a_later_choice(app_client):
    client = app_client
    url, app_id, rid, jd = sources(client)
    old = choose(preview(client, url, rid))
    client.patch(f"/api/resumes/{rid}", json={"title": "新版"})
    assert client.post(url + "/select", json=old).status_code == 409
    first, plan = select_plan(client, url, rid)
    stale = confirm(plan)
    client.patch(f"/api/resumes/{rid}", json={"content_json": {"skills": ["Redis"]}})
    assert client.get(url).json()["selection"]["state"] == "stale"
    assert client.post(url + "/confirm", json=stale).status_code == 409
    second, plan2 = select_plan(client, url, rid)
    assert client.post(url + "/select", json=first).status_code == 200
    assert client.get(url).json()["selection"]["id"] == plan2["selection"]["id"]
    assert client.post(url + "/confirm", json=stale).status_code == 409
    assert client.post(url + "/select", json={**second, "resume_id": 872}).status_code == 409
    save_jd(client, app_id, jd)
    assert client.get(url).json()["selection"]["state"] == "stale"
    assert client.post(url + "/confirm", json=confirm(plan2)).status_code == 409
    copy_id = client.post(f"/api/resumes/{rid}/copy", json={"title": "可删除副本"}).json()["id"]
    _, plan3 = select_plan(client, url, copy_id)
    assert client.delete(f"/api/resumes/{copy_id}").status_code == 200
    assert client.post(url + "/confirm", json=confirm(plan3)).status_code == 409
    assert client.get(url).json()["selection"]["state"] == "stale"
    assert snapshots(client, app_id) == []


def test_requires_confirmation_rejects_invalid_bodies_and_no_implicit_kit(app_client):
    client = app_client
    url, app_id, rid, _ = sources(client)
    request = choose(preview(client, url, rid))
    for change in [{"confirmed": False}, {"confirmed": 1}, {"body": "PRIVATE"}, {"resume_id": True}]:
        denied = client.post(url + "/select", json={**request, **change})
        assert denied.status_code == 422 and "PRIVATE" not in denied.text
    assert client.get(url).json()["selection"] is None
    _, plan = select_plan(client, url, rid)
    command = confirm(plan)
    assert client.post(url + "/confirm", content="{}").status_code == 415
    for change in [{"confirmed": False}, {"confirmed": 1}, {"submitted_at": "2025-01-01T11:30:00"},
                   {"submitted_at": "2099-01-01T00:00:00Z"}, {"selection_id": True}, {"note": "PRIVATE"}]:
        denied = client.post(url + "/confirm", json={**command, **change})
        assert denied.status_code == 422 and "PRIVATE" not in denied.text
    assert client.post(url + "/confirm", json=confirm(plan, kit=True)).status_code == 409
    assert snapshots(client, app_id) == []
    broken, _, raw_id, _ = sources(client, raw_only=True)
    assert client.get(broken, params={"resume_id": raw_id}).status_code == 422
    assert client.get(broken).json()["selection"] is None


def test_matching_kit_is_optional_and_its_content_is_rechecked(app_client):
    client = app_client
    url, app_id, rid, jd = sources(client, status="interview")
    _, _, other_rid, _ = sources(client)
    with client.app.state.db_engine.begin() as db:
        db.execute(text("INSERT INTO application_material_kits "
                        "(application_id, resume_id, jd_version_id, jd_snapshot, status, content_json) "
                        "SELECT application_id,:rid,id,jd_text,'ready',:body "
                        "FROM application_jd_versions WHERE id=:jd"),
                   {"rid": other_rid, "body": '{"messages":["PRIVATE_KIT"]}', "jd": jd})
    _, plan = select_plan(client, url, rid)
    assert plan["candidate"]["material"]["state"] == "mismatch"
    assert "PRIVATE_KIT" not in str(plan)
    assert client.post(url + "/confirm", json=confirm(plan, kit=True)).status_code == 409
    with client.app.state.db_engine.begin() as db:
        db.execute(text("UPDATE application_material_kits SET resume_id=:rid, status='submitted'"), {"rid": rid})
    legacy = client.get(url).json()
    assert legacy["candidate"]["material"]["state"] == "submitted"
    assert "PRIVATE_KIT" not in str(legacy)
    assert client.post(url + "/confirm", json=confirm(legacy, kit=True)).status_code == 409
    with client.app.state.db_engine.begin() as db:
        db.execute(text("UPDATE application_material_kits SET status='ready'"))
    aligned = client.get(url).json()
    assert aligned["candidate"]["material"]["state"] == "ready"
    with client.app.state.db_engine.begin() as db:
        db.execute(text("UPDATE application_material_kits SET content_json=:body"),
                   {"body": '{"messages":["updated"]}'})
    assert client.post(url + "/confirm", json=confirm(aligned, kit=True)).status_code == 409
    current = client.get(url).json()
    assert client.post(url + "/confirm", json=confirm(current, kit=True)).status_code == 201
    frozen, = snapshots(client, app_id)
    assert frozen["material_snapshot"] == {"messages": ["updated"]}
    assert client.get(f"/api/applications/{app_id}").json()["status"] == "interview"
    _, next_plan = select_plan(client, url, rid)
    assert client.post(url + "/confirm", json=confirm(next_plan)).status_code == 201
    assert len(snapshots(client, app_id)) == 2
    assert sum(row["material_snapshot"] is None for row in snapshots(client, app_id)) == 1


def test_late_failure_rolls_back_archive_event_stage_and_confirmation(app_client):
    client = app_client
    url, app_id, rid, _ = sources(client)
    _, plan = select_plan(client, url, rid)
    payload = confirm(plan)
    with client.app.state.db_engine.begin() as db:
        db.execute(text("CREATE TRIGGER fail_late BEFORE INSERT ON application_events "
                        "BEGIN SELECT RAISE(ABORT, 'internal trigger text'); END"))
    failed = client.post(url + "/confirm", json=payload)
    assert failed.status_code == 500 and "internal trigger" not in failed.text
    assert snapshots(client, app_id) == []
    assert client.get(url).json()["selection"]["state"] == "ready"
    assert client.get(f"/api/applications/{app_id}").json()["status"] == "pending"
    with client.app.state.db_engine.begin() as db:
        db.execute(text("DROP TRIGGER fail_late"))
    assert client.post(url + "/confirm", json=payload).status_code == 201
    assert client.post(url + "/confirm", json=payload).status_code == 200
    with client.app.state.db_engine.connect() as db:
        assert db.scalar(text("SELECT count(*) FROM application_events WHERE subtype='submission_confirmed'")) == 1


def test_plan_endpoints_share_workspace_authentication(tmp_path):
    from fastapi.testclient import TestClient

    from offerpilot.api import create_app
    from offerpilot.config import Config, save_config

    save_config(tmp_path, Config(auth_enabled=True, auth_token="test-only"))
    with TestClient(create_app(data_dir=tmp_path)) as client:
        url = "/api/applications/1/submission-plan"
        assert client.get(url).status_code == 401
        assert client.post(url + "/select", json={}).status_code == 401
        assert client.post(url + "/confirm", json={}).status_code == 401
        assert client.get(url, headers={"X-OfferPilot-Token": "test-only"}).status_code == 404
