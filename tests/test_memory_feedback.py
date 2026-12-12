"""The chat receipt describes only the specific final provider input, never memory text."""
import json
import sqlite3
from uuid import uuid4

from fastapi.testclient import TestClient

from offerpilot.ai.types import Assistant, ToolCall
from offerpilot.api import create_app


class RecordingModel:
    def __init__(self):
        self.calls = []

    def complete(self, messages, tools):
        self.calls.append(messages)
        return Assistant(content="建议先确认薪酬结构。", provider_blocks={"reasoning_content": "private reasoning"})


def test_chat_feedback_matches_provider_input_and_survives_reopen(tmp_path):
    model = RecordingModel()
    with TestClient(create_app(data_dir=tmp_path, chat_model=model)) as client:
        def save(content, category):
            result = client.post("/api/confirmed-memory", json={
                "mutation_id": str(uuid4()), "action": "confirm", "confirmed": True,
                "expected_version": 0, "content": content,
                "metadata": {"category": category, "valid_until": None},
            })
            assert result.status_code == 200, result.text
            return result.json()

        salary = save("谈薪优先固定月薪，底线是私密测试数字。", "preference")
        save("最近准备 Redis 缓存击穿面试题", "preparation")
        save("谈薪" * 900, "preference")
        response = client.post("/api/chat", json={"message": "明天要跟 HR 谈薪，怎么谈固定月薪？", "request_id": str(uuid4())})
        assert response.status_code == 200, response.text
        cid = response.json()["conversation_id"]
        history = f"/api/chat/conversations/{cid}"
        messages = client.get(history).json()
        assert "私密测试数字" not in str(messages) and "private reasoning" not in str(messages)
        assert "私密测试数字" in str(model.calls[-1])
        assert "缓存击穿" not in str(model.calls[-1])
        assert not messages[0].get("memory_receipt")
        receipt = messages[-1]["memory_receipt"]
        assert receipt["refs"] == [{"id": salary["id"], "version": 1}]
        assert receipt["budget_omitted"] == 1
        assert receipt["irrelevant"] == 1
        assert client.post("/api/chat", json={
            "message": "本轮不使用记忆。请问谈薪注意什么？", "conversation_id": cid, "request_id": str(uuid4()),
        }).status_code == 200
        assert "私密测试数字" not in str(model.calls[-1])
        assert client.get(history).json()[-1]["memory_receipt"]["opted_out"]
        deleted = client.post(f"/api/confirmed-memory/{salary['id']}", json={
            "mutation_id": str(uuid4()), "action": "delete", "confirmed": True, "expected_version": 1,
        })
        assert deleted.status_code == 200

    with sqlite3.connect(tmp_path / "data.db") as db:
        rows = db.execute("SELECT receipt_json FROM chat_memory_receipts ORDER BY message_id").fetchall()
        assert len(rows) == 2 and json.loads(rows[0][0]) == receipt
        assert "私密测试数字" not in str(rows)
    with TestClient(create_app(data_dir=tmp_path, chat_model=model)) as client:
        restored = client.get(history).json()
        assert restored[1]["memory_receipt"] == receipt
        assert "私密测试数字" not in str(restored)
        assert client.get("/api/confirmed-memory/" + salary["id"]).status_code == 404


def test_managed_snapshot_has_only_bound_refs_and_replay_does_not_recompute(tmp_path):
    from tests.test_managed_runtime_api import _wait_for_status

    model = RecordingModel()
    with TestClient(create_app(data_dir=tmp_path, chat_model=model)) as client:
        memory = client.post("/api/confirmed-memory", json={
            "mutation_id": str(uuid4()), "action": "confirm", "confirmed": True,
            "expected_version": 0, "content": "谈薪时希望有固定月薪。",
        }).json()
        body = {"request_id": str(uuid4()), "message": "我准备和 HR 谈薪"}
        submitted = client.post("/api/pilot/runtime/v1/turns", json=body).json()
        status = _wait_for_status(client, submitted["turn_id"], terminal={"completed", "failed"})
        assert status["state"] == "completed"
        path = submitted["links"]["snapshot_url"]
        messages = client.get(path).json()["durable"]["messages"]
        assert messages[-1]["memory_receipt"]["refs"] == [{"id": memory["id"], "version": 1}]
        assert "固定月薪" not in str(messages)
        assert client.post(f"/api/confirmed-memory/{memory['id']}", json={
            "mutation_id": str(uuid4()), "action": "withdraw", "confirmed": True, "expected_version": 1,
        }).status_code == 200
        assert client.post("/api/pilot/runtime/v1/turns", json=body).json()["replayed"] is True
        assert client.get(path).json()["durable"]["messages"] == messages
        assert len(model.calls) == 1


def test_confirmation_followup_uses_version_after_pending_and_only_for_that_answer(tmp_path):
    class PendingModel(RecordingModel):
        def complete(self, messages, tools):
            if not self.calls:
                self.calls.append(messages)
                return Assistant(tool_calls=[ToolCall(
                    "w1", "update_application_status", json.dumps({"id": 1, "status": "offer"}),
                )])
            return super().complete(messages, tools)

    model = PendingModel()
    with TestClient(create_app(data_dir=tmp_path, chat_model=model)) as client:
        memory = client.post("/api/confirmed-memory", json={
            "mutation_id": str(uuid4()), "action": "confirm", "confirmed": True,
            "expected_version": 0, "content": "回答时请先给结论。",
        }).json()
        application = client.post("/api/applications", json={
            "company_name": "Synthetic", "position_name": "Engineer", "status": "interview",
        }).json()
        pending = client.post("/api/chat", json={
            "message": "把这条投递改成 offer", "conversation_id": 0,
            "context_type": "application", "context_ref": str(application["id"]),
        }).json()
        assert "先给结论" in str(model.calls[0])
        assert client.post(f"/api/confirmed-memory/{memory['id']}", json={
            "mutation_id": str(uuid4()), "action": "confirm", "confirmed": True,
            "expected_version": 1, "content": "回答时请用简短的段落。",
        }).status_code == 200
        response = client.post("/api/chat/confirm", json={
            "conversation_id": pending["conversation_id"], "approved": True,
            "confirmation_token": pending["pending_action"]["confirmation_token"],
        })
        assert response.status_code == 200
        assert len(model.calls) == 2 and "简短的段落" in str(model.calls[1])
        assert "先给结论" not in str(model.calls[1])
        history = client.get(f"/api/chat/conversations/{pending['conversation_id']}").json()
        assert not any("memory_receipt" in m for m in history[:-1])
        assert history[-1]["memory_receipt"]["refs"] == [{"id": memory["id"], "version": 2}]
