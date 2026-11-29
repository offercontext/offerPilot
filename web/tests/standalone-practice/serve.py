# ruff: noqa: E402
"""Actual app with a throwaway workspace and an opt-in local quick mock fixture."""
import json
import os
import socket
import sys
from pathlib import Path

import uvicorn

_connect = socket.socket.connect


def _local_only(sock, address):
    if isinstance(address, tuple) and address[0] not in {"127.0.0.1", "::1", "localhost"}:
        raise OSError("Synthetic workspace disallows external network")
    return _connect(sock, address)


socket.socket.connect = _local_only
os.environ["LITELLM_LOCAL_MODEL_COST_MAP"] = "True"

from offerpilot.ai.types import Assistant
from offerpilot.api import create_app
from offerpilot.config import Config, save_config

root, port, model_audit = Path(sys.argv[1]), int(sys.argv[2]), Path(sys.argv[3])
root.mkdir(parents=True, exist_ok=True)


class FixtureModel:
    supports_json_schema = False

    def complete(self, messages, tools, **kwargs):
        if not (root / "enable-quick-mock-fixture").exists():
            model_audit.write_text("unexpected model call", encoding="utf-8")
            raise AssertionError("Standalone exercise must never call a model")
        payload = json.loads(messages[-1].content)
        if any("mock-interview-feedback-v1" in message.content for message in messages):
            turn = next(item for item in payload["evidence_catalog"] if item["source"] == "turn")
            result = {
                "schema_version": "mock-interview-feedback-v1", "proposal_status": "normal",
                "strengths": [{
                    "id": "strength-1", "text": "回答有清晰的拆解顺序。", "evidence_ids": [turn["id"]],
                }],
                "practice_points": [], "follow_up_questions": [], "next_practice_steps": [],
            }
            kind = "feedback"
        else:
            turns = [item for item in payload["evidence_catalog"] if item["source"] == "turn"]
            result = {
                "question": "你如何验证稳定性？" if turns else "请结合 Python 说明你的推进方式。",
                "evidence_ids": [turns[-1]["id"], "ev_001"] if turns else ["ev_001"],
            }
            kind = "follow-up" if turns else "initial"
        with model_audit.open("a", encoding="utf-8") as output:
            output.write(kind + "\n")
        return Assistant(content=json.dumps(result, ensure_ascii=False))


save_config(root, Config(auth_enabled=True, auth_token="fixture-practice-only"))
model = FixtureModel()
app = create_app(
    data_dir=root, static_dir=Path("web/dist"), chat_model=model, title_model=model,
)
uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
