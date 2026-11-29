# ruff: noqa: E402
"""Actual app with a throwaway workspace and a model that rejects every call."""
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

from offerpilot.api import create_app
from offerpilot.config import Config, save_config

root, port, model_audit = Path(sys.argv[1]), int(sys.argv[2]), Path(sys.argv[3])
root.mkdir(parents=True, exist_ok=True)


class NoModel:
    supports_json_schema = False

    def complete(self, *args, **kwargs):
        model_audit.write_text("unexpected model call", encoding="utf-8")
        raise AssertionError("Standalone exercise must never call a model")


save_config(root, Config(auth_enabled=True, auth_token="fixture-practice-only"))
model = NoModel()
app = create_app(
    data_dir=root, static_dir=Path("web/dist"), chat_model=model, title_model=model,
)
uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
