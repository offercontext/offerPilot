"""User-confirmed tailoring. No model, no edits to the source or application."""
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from uuid import uuid4
from zipfile import ZipFile

from sqlalchemy import text

from tests.test_interview_stories_api import _note, _payload
from tests.test_resume_export import download, pdf_text, preview


def save_jd(client, app_id, previous=None):
    response = client.post(f"/api/applications/{app_id}/job-description/versions", json={
        "jd_text": "Java、Redis、Kafka" if previous is None else "Python",
        "source_url": None, "expected_current_version_id": previous, "idempotency_key": str(uuid4()),
    })
    assert response.status_code == 201, response.text
    return response.json()["id"]


def setup(client, content=None):
    app_id = client.post("/api/applications", json={
        "company_name": "星云数据", "position_name": "后端开发", "notes": "UNRELATED_PRIVATE",
    }).json()["id"]
    rid = client.post("/api/resumes", json={"title": "我的简历", "content_json": content or {
        "contact": {"name": "测试者"}, "projects": [{"name": "订单服务", "highlights": [
            "梳理业务流程", "用 Java 开发支付接口", "对接账单",
        ]}], "skills": ["Kafka"], "raw_text": "项目经历：负责 Redis 缓存。PRIVATE_RAW",
        "additional_text": "原有补充",
    }}).json()["id"]
    return f"/api/resumes/{rid}/tailoring", {
        "application_id": app_id, "jd_version_id": save_jd(client, app_id),
    }


def edit(line=None, value="使用 Redis 优化订单读取"):
    return {"section": "projects", "item": 0, "line": line, "text": value,
            "promote": line is not None, "reference": None}


def prepare(client, path, params):
    response = client.get(path, params=params)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    source = response.json()
    return source, {
        **params, "source_fingerprint": source["source_fingerprint"],
        "idempotency_key": str(uuid4()), "confirmed": True, "title": "后端开发 · 星云数据",
        "edits": [edit(1, "用 Java 开发支付接口"), edit()],
    }


def test_confirm_once_preserves_parent_and_exports_exact_accepted_text(app_client):
    client = app_client
    path, params = setup(client)
    before = client.get("/api/resumes").json()
    original_app = client.get(f"/api/applications/{params['application_id']}").json()
    source, body = prepare(client, path, params)
    assert source["resume_id"] == before[0]["id"] and source["content"]["skills"] == ["Kafka"]
    assert "UNRELATED_PRIVATE" not in str(source)
    assert client.get("/api/resumes").json() == before
    body["edits"].append({**edit(value="维护 Kafka 消息消费"), "section": "additional_text", "item": None})
    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(lambda _: client.post(path, json=body), range(2)))
    assert sorted(r.status_code for r in responses) == [200, 201]
    assert responses[0].json() == responses[1].json()
    child = responses[0].json()
    assert child["parent_resume_id"] == before[0]["id"] and not child["is_master"]
    assert child["content_json"]["projects"][0]["highlights"] == [
        "用 Java 开发支付接口", "梳理业务流程", "对接账单", "使用 Redis 优化订单读取",
    ]
    assert child["content_json"]["additional_text"] == "原有补充\n维护 Kafka 消息消费"
    assert "PRIVATE_RAW" not in str(child)
    assert client.get("/api/resumes").json() == [child, *before]
    assert client.get(f"/api/applications/{params['application_id']}").json() == original_app
    assert client.post(path, json={**body, "title": "changed"}).status_code == 409
    pdf = preview(client, child["id"])
    assert pdf.status_code == 200
    doc = download(client, child["id"], pdf.headers["X-Resume-Export-Fingerprint"], "docx")
    with ZipFile(BytesIO(doc.content)) as archive:
        xml = archive.read("word/document.xml").decode()
    for content in [xml, pdf_text(pdf.content)]:
        assert "Redis" in content and "Kafka" in content and "Java" in content
        assert "PRIVATE_RAW" not in content
    client.patch(f"/api/resumes/{child['id']}", json={"title": "已修改"})
    assert client.post(path, json=body).status_code == 409
    assert len(client.get("/api/resumes").json()) == 2


def test_denies_unconfirmed_out_of_range_duplicate_and_stale_requests(app_client):
    client = app_client
    path, params = setup(client)
    source, body = prepare(client, path, params)
    for override in [
        {"confirmed": False}, {"confirmed": 1}, {"edits": []}, {"is_master": True},
        {"edits": [edit(1), edit(1, "另一段")]}, {"edits": [edit(9)]},
        {"edits": [edit(0, "梳理业务流程")]}, {"edits": [edit(value=" ")]},
        {"edits": [{**edit(), "section": "raw_text"}]}, {"edits": [edit(value="超" * 401)]},
        {"edits": [edit(False)]}, {"edits": [edit(-1)]}, {"edits": [edit(), edit()]},
    ]:
        rejected = client.post(path, json={**body, **override})
        assert rejected.status_code == 422, rejected.text
        assert "使用 Redis 优化订单读取" not in rejected.text
    unsupported = client.post(path, json={**body, "edits": [edit(value="经历 \U0001f680")]})
    assert unsupported.status_code == 422
    assert unsupported.json()["error_code"] == "resume_export_unsupported_text"
    assert client.post(path, content=b"{}", headers={"Content-Type": "text/plain"}).status_code == 415
    rid = source["resume_id"]
    client.patch(f"/api/resumes/{rid}", json={"content_json": {**source["content"], "raw_text": "已更改"}})
    assert client.post(path, json=body).status_code == 409
    _, body = prepare(client, path, params)
    save_jd(client, params["application_id"], params["jd_version_id"])
    assert client.post(path, json=body).status_code == 409
    assert client.get(path, params=params).status_code == 409
    assert len(client.get("/api/resumes").json()) == 1


def test_rechecks_only_selected_history_and_current_confirmed_story(app_client):
    client = app_client
    path, params = setup(client)
    history = client.post("/api/resumes", json={"title": "旧简历", "content_json": {
        "projects": [{"highlights": ["用 Redis 降低读取压力"]}], "raw_text": "HISTORY_PRIVATE",
        "contact": {"phone": "PRIVATE_PHONE"},
    }}).json()
    note = _note(client)
    payload = _payload(note["id"])
    payload["content"]["blocks"][0].update(kind="action", text="排查 Kafka 消费延迟")
    payload["evidence_links"][1]["target_id"] = "action_001"
    story = client.post("/api/interview-stories", json=payload)
    assert story.status_code == 201, story.text
    source, body = prepare(client, path, params)
    hints = {item["kind"]: item for item in source["hints"]}
    assert hints["history"]["lines"] == ["用 Redis 降低读取压力"]
    assert hints["story"]["lines"] == ["排查 Kafka 消费延迟"]
    assert "PRIVATE_PHONE" not in str(hints) and "HISTORY_PRIVATE" not in str(hints)
    assert "self_reflection" not in str(hints)
    client.patch(f"/api/resumes/{history['id']}", json={"title": "已变更"})
    client.post(f"/api/interview-stories/{story.json()['id']}/archive",
                json={"expected_story_revision": story.json()["story_revision"]})
    for hint in hints.values():
        reference = {key: hint[key] for key in ["kind", "id", "fingerprint"]}
        assert client.post(path, json={
            **body, "edits": [{**edit(), "reference": reference}],
        }).status_code == 409
    current, _ = prepare(client, path, params)
    assert [item["kind"] for item in current["hints"]] == ["history"]
    assert client.post(path, json=body).status_code == 201


def test_failed_insert_rolls_back_resume_and_receipt(app_client):
    client = app_client
    path, params = setup(client)
    _, body = prepare(client, path, params)
    with client.app.state.db_engine.begin() as db:
        db.execute(text("CREATE TRIGGER tailoring_abort BEFORE INSERT ON resume_tailoring_receipts "
                        "BEGIN SELECT RAISE(ABORT, 'forced'); END"))
    response = client.post(path, json=body)
    assert response.status_code == 500 and "forced" not in response.text
    assert len(client.get("/api/resumes").json()) == 1
    with client.app.state.db_engine.begin() as db:
        db.execute(text("DROP TRIGGER tailoring_abort"))
    assert client.post(path, json=body).status_code == 201


def test_unsupported_export_shape_does_not_silently_discard_fields(app_client):
    path, params = setup(app_client, {"projects": [{"bullets": ["使用 Redis"]}]})
    response = app_client.get(path, params=params)
    assert response.status_code == 422
    assert response.json()["error_code"] == "resume_export_unsupported_fields"
    assert len(app_client.get("/api/resumes").json()) == 1


def test_raw_only_requires_explicit_text_and_empty_supplements_stay_private(app_client):
    path, params = setup(app_client, {"raw_text": "仅供查阅的原文，未采纳内容"})
    source, body = prepare(app_client, path, params)
    assert source["empty"]
    assert app_client.post(path, json=body).status_code == 422
    addition = {**edit(), "section": "additional_text", "item": None}
    saved = app_client.post(path, json={**body, "edits": [addition]})
    assert saved.status_code == 201
    assert saved.json()["content_json"] == {"additional_text": addition["text"]}
    assert "未采纳内容" not in saved.text
    assert app_client.get(path, params=params).json()["content"] == source["content"]
