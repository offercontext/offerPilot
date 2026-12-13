"""A verified temporary tokenizer cache for tests, including archived OfferPilot builds."""
import hashlib
from importlib.metadata import distribution
from pathlib import Path

KEY = "9b5ad71b2ce5302211f9c61530b329a4922fc6a4"
SHA = "223921b76ee99bde995b7ff738513eef100fb51d18c93597a113bcffe865b2a7"


def verified_tokenizer_cache(tmp_path: Path) -> Path:
    # Historical versions eagerly import LiteLLM before any current adapter can run.
    resource = Path(distribution("litellm").locate_file("litellm/litellm_core_utils/tokenizers/" + KEY))
    canonical = resource.read_bytes().replace(b"\r\n", b"\n")
    assert hashlib.sha256(canonical).hexdigest() == SHA
    destination = tmp_path / "valid-cache"
    destination.mkdir()
    (destination / KEY).write_bytes(canonical)
    return destination
