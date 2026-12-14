"""A verified temporary tokenizer cache for tests, including archived OfferPilot builds."""
import hashlib
import os
from importlib.metadata import distribution
from pathlib import Path

KEY = "9b5ad71b2ce5302211f9c61530b329a4922fc6a4"
SHA = "223921b76ee99bde995b7ff738513eef100fb51d18c93597a113bcffe865b2a7"


def cold_tokenizer_environment() -> dict[str, str]:
    # A previous LiteLLM import sets TIKTOKEN_CACHE_DIR to its bundled wheel.
    # A cold process must exercise default loading, not the explicit-cache path.
    return {key: value for key, value in os.environ.items()
            if key not in {"TIKTOKEN_CACHE_DIR", "CUSTOM_TIKTOKEN_CACHE_DIR", "DATA_GYM_CACHE_DIR"}}


def verified_tokenizer_cache(tmp_path: Path) -> Path:
    # Historical versions eagerly import LiteLLM before any current adapter can run.
    resource = Path(distribution("litellm").locate_file("litellm/litellm_core_utils/tokenizers/" + KEY))
    canonical = resource.read_bytes().replace(b"\r\n", b"\n")
    assert hashlib.sha256(canonical).hexdigest() == SHA
    destination = tmp_path / "valid-cache"
    destination.mkdir()
    (destination / KEY).write_bytes(canonical)
    return destination
