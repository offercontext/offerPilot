"""Stable UI provenance checks, never part of model or tool context."""
from datetime import timezone
from hashlib import sha256
import json

from offerpilot.models import ChatMessage


def message_source_token(message: ChatMessage) -> str:
    created = message.created_at.replace(tzinfo=message.created_at.tzinfo or timezone.utc)
    identity = ["memory-source-v1", message.conversation_id, message.id, message.role,
                created.isoformat(), message.content, message.image_refs_json,
                message.tool_calls, message.tool_call_id, message.operation_id]
    return sha256(json.dumps(identity, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
