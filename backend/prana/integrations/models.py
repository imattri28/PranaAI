from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from ..core.db import Base, Timestamps, UUIDPk

INTEGRATION_SCOPES = ("resources:write", "services:write", "doctors:write", "schedules:write", "resources:read")


class IntegrationClient(Base, UUIDPk, Timestamps):
    """A machine credential bound to exactly one hospital. Only the key's SHA-256 is stored."""

    __tablename__ = "integration_clients"
    hospital_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="CASCADE"),
                                                   nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False, default="REST_API")  # REST_API | HMIS_AGENT
    vendor: Mapped[str | None] = mapped_column(String(120))
    key_prefix: Mapped[str] = mapped_column(String(12), nullable=False, unique=True)
    key_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    scopes: Mapped[list[str]] = mapped_column(ARRAY(String(32)), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="ACTIVE")
    expected_interval_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=15)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(Text)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))

    __table_args__ = (
        CheckConstraint("status IN ('ACTIVE','REVOKED')", name="status_valid"),
        CheckConstraint("kind IN ('REST_API','HMIS_AGENT')", name="kind_valid"),
    )


class ImportBatch(Base, UUIDPk, Timestamps):
    """CSV import: upload → validate → preview → commit (or discard). Rows are validated before commit."""

    __tablename__ = "import_batches"
    hospital_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="CASCADE"),
                                                   nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)  # RESOURCES | SERVICES | DOCTORS | SCHEDULES
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="PREVIEWED")
    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    rows: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list)
    errors: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list)
    result: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    committed_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    committed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint("kind IN ('RESOURCES','SERVICES','DOCTORS','SCHEDULES')", name="kind_valid"),
        CheckConstraint("status IN ('PREVIEWED','COMMITTED','DISCARDED','FAILED')", name="status_valid"),
    )


class IdempotencyRecord(Base):
    """Stores the response to a write request keyed by (scope, Idempotency-Key) for safe client retries."""

    __tablename__ = "idempotency_records"
    scope: Mapped[str] = mapped_column(String(80), primary_key=True)  # e.g. integration:<id>
    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    status_code: Mapped[int] = mapped_column(Integer, nullable=False)
    response: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
