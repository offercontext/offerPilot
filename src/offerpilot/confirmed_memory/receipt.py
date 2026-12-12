"""Content-free references bound to exactly one successful assistant message."""
from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, ValidationError


class MemoryRef(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)
    id: str = Field(pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
    version: int = Field(gt=0)


class MemoryReceipt(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)
    refs: tuple[MemoryRef, ...] = Field(default=(), max_length=100)
    irrelevant: int = Field(default=0, ge=0, le=100)
    budget_omitted: int = Field(default=0, ge=0, le=100)
    opted_out: bool = False
    unavailable: bool = False


def read_receipt(raw: str | None) -> MemoryReceipt | None:
    if not raw or len(raw) > 16_384:
        return None
    try:
        return MemoryReceipt.model_validate_json(raw)
    except ValidationError:
        # Never echo invalid diagnostic data or make historical messages unreadable.
        return None
