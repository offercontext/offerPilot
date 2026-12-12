from datetime import datetime, timezone
import json
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine, event, select, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from offerpilot.confirmed_memory.api import register_memory_routes
from offerpilot.confirmed_memory.models import (
    ChatMemoryReceipt, ConfirmedMemoryMutation, ConfirmedMemoryVersionSource,
)
from offerpilot.confirmed_memory.repository import (
    ConfirmedMemoryRepository, MemoryConflict, MemoryGone, MemoryMutation,
)
from offerpilot.models import Base, ChatMessage, Conversation
from offerpilot.confirmed_memory.source import message_source_token


@pytest.fixture
def repository():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)

    @event.listens_for(engine, "connect")
    def foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(engine)
    repo = ConfirmedMemoryRepository(sessionmaker(engine))
    with repo.sessions.begin() as session:
        session.add_all([Conversation(id=1, title="first"), Conversation(id=2, title="second")])
        session.flush()
        session.add_all([
            ChatMessage(id=1, conversation_id=1, role="user", content="希望留在杭州",
                        created_at=datetime(2026, 12, 12, 12, tzinfo=timezone.utc)),
            ChatMessage(id=2, conversation_id=2, role="user", content="其他对话"),
            ChatMessage(id=3, conversation_id=1, role="tool", content="工具结果"),
            ChatMessage(id=4, conversation_id=1, role="assistant", content="建议"),
            ChatMessage(id=5, conversation_id=1, role="user", content="   "),
        ])
    yield repo
    engine.dispose()


def message_source(repository, message_id=1, conversation_id=1):
    with repository.sessions() as session:
        message = session.get(ChatMessage, message_id)
        return {"conversation_id": conversation_id, "message_id": message_id,
                "token": message_source_token(message) if message else "0" * 64}


def command(version=0, **changes):
    return MemoryMutation.model_validate({
        "mutation_id": str(uuid4()), "action": "confirm", "expected_version": version,
        "confirmed": True, "content": "希望留在杭州", **changes,
    })


def receipt(repository, message_id, refs, **changes):
    with repository.sessions.begin() as session:
        if session.get(ChatMessage, message_id) is None:
            session.add(ChatMessage(id=message_id, conversation_id=1, role="assistant", content="建议"))
            session.flush()
        session.add(ChatMemoryReceipt(message_id=message_id, receipt_json=json.dumps({"refs": refs, **changes})))


def test_source_is_per_version_and_only_detail_discloses_server_owned_message_metadata(repository):
    create = command(source=message_source(repository))
    saved = repository.mutate(None, create)
    assert "source" not in saved and "recent_usage" not in saved and "versions" not in saved
    assert "versions" not in repository.list()[0]
    details = repository.get(saved["id"])
    assert details["recent_usage"] == []
    assert details["versions"][0]["source"] == {
        "conversation_id": 1, "message_id": 1, "role": "user", "created_at": "2026-12-12T12:00:00+00:00", "token": message_source(repository)["token"],
    }
    assert "希望留在杭州" not in str(details["versions"][0]["source"])
    assert repository.mutate(None, create) == saved
    repository.mutate(saved["id"], command(1, content="现在选择上海"))
    versions = repository.get(saved["id"])["versions"]
    assert "source" in versions[0] and "source" not in versions[1]
    assert repository.mutate(None, create)["current_version"] == 2


def test_upgraded_retry_of_legacy_command_does_not_create_or_attach_source(repository):
    create = command()
    saved = repository.mutate(None, create)
    upgraded = create.model_copy(update={"source": command(source=message_source(repository)).source})
    assert repository.mutate(None, upgraded) == saved
    assert "source" not in repository.get(saved["id"])["versions"][0]
    with pytest.raises(MemoryConflict, match="mutation_id_conflict"):
        repository.mutate(None, upgraded.model_copy(update={"content": "改了内容"}))
    fresh = command(source=message_source(repository))
    repository.mutate(None, fresh)
    with pytest.raises(MemoryConflict, match="mutation_id_conflict"):
        repository.mutate(None, fresh.model_copy(update={"source": upgraded.source.model_copy(update={"message_id": 2})}))


@pytest.mark.parametrize("source", [
    {"conversation_id": 1, "message_id": 999}, {"conversation_id": 1, "message_id": 2},
    {"conversation_id": 1, "message_id": 3}, {"conversation_id": 1, "message_id": 4},
    {"conversation_id": 1, "message_id": 5},
])
def test_unavailable_or_mismatched_source_rolls_back_entire_confirmation(repository, source):
    with pytest.raises(MemoryConflict, match="memory_source_unavailable"):
        repository.mutate(None, command(source=message_source(repository, source["message_id"], source["conversation_id"])))
    assert repository.list() == []
    with repository.sessions() as session:
        assert session.scalars(select(ConfirmedMemoryMutation)).all() == []


@pytest.mark.parametrize("changes", [
    {"source": None}, {"source": {"conversation_id": 1, "message_id": True}},
    {"source": {"conversation_id": "1", "message_id": 1}},
    {"source": {"conversation_id": 1, "message_id": 0}},
    {"source": {"conversation_id": 1, "message_id": 1, "role": "user"}},
    {"action": "withdraw", "content": "", "source": {"conversation_id": 1, "message_id": 1}},
    {"action": "delete", "content": "", "source": {"conversation_id": 1, "message_id": 1}},
])
def test_source_command_rejects_unconfirmed_provenance_shape(changes):
    if isinstance(changes.get("source"), dict):
        changes = {**changes, "source": {"token": "0" * 64, **changes["source"]}}
    with pytest.raises(ValidationError):
        command(**changes)


@pytest.mark.parametrize("delete", ["chat_messages", "conversations"])
def test_deleted_source_is_cleared_and_old_create_replay_cannot_rebind_reused_ids(repository, delete):
    create = command(source=message_source(repository))
    saved = repository.mutate(None, create)
    with repository.sessions.begin() as session:
        session.execute(text(f"DELETE FROM {delete} WHERE id=1"))
        assert not session.scalars(select(ConfirmedMemoryVersionSource)).all()
        if delete == "conversations":
            session.add(Conversation(id=1, title="replacement"))
            session.flush()
        session.add(ChatMessage(id=1, conversation_id=1, role="user", content="重用 ID 的新内容"))
    assert "source" not in repository.get(saved["id"])["versions"][0]
    assert repository.mutate(None, create) == saved
    assert "source" not in repository.get(saved["id"])["versions"][0]


@pytest.mark.parametrize("delete", ["chat_messages", "conversations"])
def test_delayed_first_confirmation_rejects_deleted_and_reused_message_identity(repository, delete):
    pending = command(source=message_source(repository))
    with repository.sessions.begin() as session:
        session.execute(text(f"DELETE FROM {delete} WHERE id=1"))
        if delete == "conversations":
            session.add(Conversation(id=1, title="replacement"))
            session.flush()
        session.add(ChatMessage(id=1, conversation_id=1, role="user", content="完全不同的新消息"))
    with pytest.raises(MemoryConflict, match="memory_source_unavailable"):
        repository.mutate(None, pending)
    assert repository.list() == []
    assert repository.mutate(None, command(source=message_source(repository)))["state"] == "active"


def test_changed_source_body_invalidates_old_pointer_and_pending_confirmation(repository):
    pending = command(source=message_source(repository))
    saved = repository.mutate(None, pending)
    with repository.sessions.begin() as session:
        session.get(ChatMessage, 1).content = "消息后来改变了"
    assert "source" not in repository.get(saved["id"])["versions"][0]
    with pytest.raises(MemoryConflict, match="memory_source_unavailable"):
        repository.mutate(saved["id"], command(1, source=pending.source.model_dump()))


@pytest.mark.parametrize("token", [None, 123, "short", "A" * 64])
def test_source_token_is_required_and_strict(token):
    with pytest.raises(ValidationError):
        command(source={"conversation_id": 1, "message_id": 1, "token": token})
    with pytest.raises(ValidationError):
        command(source={"conversation_id": 1, "message_id": 1})


def test_assistant_correction_requires_matching_current_receipt_and_does_not_replay_against_new_version(repository):
    saved = repository.mutate(None, command())
    receipt(repository, 4, [{"id": saved["id"], "version": 1}])
    correct = command(1, content="更正为上海", source=message_source(repository, 4))
    corrected = repository.mutate(saved["id"], correct)
    assert repository.get(saved["id"])["versions"][-1]["source"]["role"] == "assistant"
    assert repository.mutate(saved["id"], correct) == corrected
    with pytest.raises(MemoryConflict, match="memory_source_unavailable"):
        repository.mutate(saved["id"], command(2, source=message_source(repository, 4)))
    assert len(repository.get(saved["id"])["versions"]) == 2


@pytest.mark.parametrize("withdraw", [False, True])
def test_assistant_correction_does_not_reactivate_withdrawn_or_expired_memory(repository, withdraw):
    saved = repository.mutate(None, command(metadata={
        "category": "goal", "valid_until": None if withdraw else "2000-01-01T00:00:00Z",
    }))
    if withdraw:
        saved = repository.mutate(saved["id"], command(1, action="withdraw", content=""))
    version = saved["current_version"]
    receipt(repository, 4, [{"id": saved["id"], "version": version}])
    with pytest.raises(MemoryConflict, match="memory_source_unavailable"):
        repository.mutate(saved["id"], command(version, source=message_source(repository, 4)))


def test_deletion_erases_source_links_for_all_versions(repository):
    saved = repository.mutate(None, command(source=message_source(repository)))
    repository.mutate(saved["id"], command(1, source=message_source(repository, 2, 2)))
    repository.mutate(saved["id"], command(2, action="delete", content=""))
    with repository.sessions() as session:
        assert session.scalars(select(ConfirmedMemoryVersionSource)).all() == []


@pytest.mark.parametrize("changes", [
    {"opted_out": True}, {"unavailable": True}, {"refs": []},
    {"refs": [{"id": str(uuid4()), "version": 1}]},
])
def test_assistant_correction_rejects_skipped_unavailable_and_unrelated_receipts(repository, changes):
    saved = repository.mutate(None, command())
    refs = changes.pop("refs", [{"id": saved["id"], "version": 1}])
    receipt(repository, 4, refs, **changes)
    with pytest.raises(MemoryConflict, match="memory_source_unavailable"):
        repository.mutate(saved["id"], command(1, source=message_source(repository, 4)))


def test_recent_usage_is_bounded_newest_first_and_validates_each_original_receipt(repository):
    saved = repository.mutate(None, command())
    repository.mutate(saved["id"], command(1, content="目标上海"))
    for message_id in range(10, 22):
        receipt(repository, message_id, [{"id": saved["id"], "version": 1 if message_id < 16 else 2}])
    receipt(repository, 22, [{"id": saved["id"], "version": 2}], opted_out=True)
    receipt(repository, 23, [{"id": saved["id"], "version": 2}], unavailable=True)
    receipt(repository, 24, [{"id": saved["id"], "version": 2}], extra=1)
    receipt(repository, 25, [{"id": saved["id"], "version": 2}] * 2)
    receipt(repository, 26, [{"id": saved["id"], "version": 999}])
    used = repository.get(saved["id"])["recent_usage"]
    assert [item["message_id"] for item in used] == list(range(21, 11, -1))
    assert {item["version"] for item in used} == {1, 2}
    assert all(set(item) == {"conversation_id", "message_id", "version", "created_at", "token"} for item in used)
    with repository.sessions.begin() as session:
        session.execute(text("DELETE FROM chat_messages WHERE id=21"))
    assert repository.get(saved["id"])["recent_usage"][0]["message_id"] == 20
    repository.mutate(saved["id"], command(2, action="delete", content=""))
    with pytest.raises(MemoryGone):
        repository.get(saved["id"])
    with repository.sessions() as session:
        assert session.scalars(select(ConfirmedMemoryVersionSource)).all() == []


def test_api_returns_source_conflict_and_read_only_history_contract(repository):
    app = FastAPI()
    register_memory_routes(app, repository.sessions)
    with TestClient(app) as client:
        response = client.post("/api/confirmed-memory", json=command(
            source=message_source(repository, 2),
        ).model_dump(mode="json", exclude_unset=True))
        assert response.status_code == 409 and response.json()["error_code"] == "memory_source_unavailable"
        response = client.post("/api/confirmed-memory", json=command(
            source=message_source(repository),
        ).model_dump(mode="json", exclude_unset=True))
        assert response.status_code == 200
        saved = response.json()
        details = client.get(f"/api/confirmed-memory/{saved['id']}").json()
        assert details["versions"][0]["source"]["message_id"] == 1
        assert details["recent_usage"] == []
        assert "versions" not in client.get("/api/confirmed-memory").json()[0]


def test_chat_and_runtime_history_supply_matching_tokens_without_adding_them_to_model_context(tmp_path):
    from offerpilot.api import create_app
    from tests.test_memory_feedback import RecordingModel
    from tests.test_managed_runtime_api import _wait_for_status

    model = RecordingModel()
    with TestClient(create_app(data_dir=tmp_path, chat_model=model)) as client:
        submitted = client.post("/api/pilot/runtime/v1/turns", json={
            "request_id": str(uuid4()), "message": "希望在杭州寻找后端岗位",
        }).json()
        status = _wait_for_status(client, submitted["turn_id"], terminal={"completed", "failed"})
        assert status["state"] == "completed"
        durable = client.get(submitted["links"]["snapshot_url"]).json()["durable"]["messages"]
        conversation_id = durable[0]["conversation_id"]
        messages = client.get(f"/api/chat/conversations/{conversation_id}").json()
        assert [m["memory_source_token"] for m in durable] == [m["memory_source_token"] for m in messages]
        assert all(len(m["memory_source_token"]) == 64 for m in messages)
        assert "memory_source_token" not in str(model.calls)
        assert all(m["memory_source_token"] not in str(model.calls) for m in messages)
        source = {"conversation_id": conversation_id, "message_id": messages[0]["id"],
                  "token": messages[0]["memory_source_token"]}
        saved = client.post("/api/confirmed-memory", json=command(source=source).model_dump(
            mode="json", exclude_unset=True,
        )).json()
        details = client.get(f"/api/confirmed-memory/{saved['id']}").json()
        assert details["versions"][0]["source"]["token"] == source["token"]
