from __future__ import annotations

from sqlalchemy import ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from offerpilot.models import Base


class ConfirmedMemory(Base):
    __tablename__ = "confirmed_memories"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    current_version: Mapped[int] = mapped_column(Integer, nullable=False)
    state: Mapped[str] = mapped_column(String(16), nullable=False)


class ConfirmedMemoryVersion(Base):
    __tablename__ = "confirmed_memory_versions"
    __table_args__ = (UniqueConstraint("memory_id", "version"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    memory_id: Mapped[str] = mapped_column(ForeignKey("confirmed_memories.id"), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    confirmed_at: Mapped[str] = mapped_column(String(40), nullable=False)


class ConfirmedMemoryMutation(Base):
    __tablename__ = "confirmed_memory_mutations"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    memory_id: Mapped[str] = mapped_column(ForeignKey("confirmed_memories.id"), nullable=False)
    fingerprint: Mapped[str] = mapped_column(String(64), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)


class ConfirmedMemoryVersionMetadata(Base):
    """Immutable metadata for one confirmed version; absent legacy rows are unknown."""
    __tablename__ = "confirmed_memory_version_metadata"
    version_id: Mapped[str] = mapped_column(ForeignKey("confirmed_memory_versions.id"), primary_key=True)
    category: Mapped[str] = mapped_column(String(24), nullable=False)
    valid_until: Mapped[str | None] = mapped_column(String(40), nullable=True)


class ChatMemoryReceipt(Base):
    """Message-owned recall metadata containing refs and counts without memory text."""

    __tablename__ = "chat_memory_receipts"
    message_id: Mapped[int] = mapped_column(
        ForeignKey("chat_messages.id", ondelete="CASCADE"), primary_key=True,
    )
    receipt_json: Mapped[str] = mapped_column(Text, nullable=False)


class ConfirmedMemoryVersionSource(Base):
    """A confirmed version's message pointer, without a second copy of chat text."""

    __tablename__ = "confirmed_memory_version_sources"
    version_id: Mapped[str] = mapped_column(
        ForeignKey("confirmed_memory_versions.id", ondelete="CASCADE"), primary_key=True,
    )
    message_id: Mapped[int] = mapped_column(
        ForeignKey("chat_messages.id", ondelete="CASCADE"), nullable=False,
    )
    token: Mapped[str] = mapped_column(String(64), nullable=False)
