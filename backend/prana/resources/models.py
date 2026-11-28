from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Computed,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from ..core.db import Base, Timestamps, UUIDPk

RESOURCE_CATEGORIES = ("BED", "EQUIPMENT")
UPDATE_SOURCES = ("PORTAL", "API", "CSV", "HMIS_AGENT", "SYSTEM")


class ResourceType(Base):
    """Canonical resource catalogue — every source maps onto these codes."""

    __tablename__ = "resource_types"
    code: Mapped[str] = mapped_column(String(32), primary_key=True)  # ICU_BED, VENTILATOR, ...
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    category: Mapped[str] = mapped_column(String(16), nullable=False)
    unit: Mapped[str] = mapped_column(String(16), nullable=False, default="count")
    default_freshness_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=60)
    is_critical: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)  # shortage alerts
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=100)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    __table_args__ = (CheckConstraint("category IN ('BED','EQUIPMENT')", name="category_valid"),
                      CheckConstraint("default_freshness_minutes BETWEEN 1 AND 10080", name="freshness_range"))


class ResourceInventory(Base, UUIDPk, Timestamps):
    """Current state of one resource at one hospital. Derived counts are generated columns."""

    __tablename__ = "resource_inventory"
    hospital_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="CASCADE"),
                                                   nullable=False)
    resource_code: Mapped[str] = mapped_column(String(32), ForeignKey("resource_types.code"), nullable=False)
    total_capacity: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    out_of_service: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    occupied: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    reserved: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    operational_capacity: Mapped[int] = mapped_column(Integer, Computed("total_capacity - out_of_service",
                                                                        persisted=True))
    available: Mapped[int] = mapped_column(Integer, Computed("total_capacity - out_of_service - occupied - reserved",
                                                             persisted=True))
    version: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    reported_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # source's observation time
    received_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # when Prana accepted it
    source: Mapped[str | None] = mapped_column(String(16))
    reported_by: Mapped[str | None] = mapped_column(String(80))  # user:<id> | integration:<id>
    verification_status: Mapped[str] = mapped_column(String(16), nullable=False, default="SELF_REPORTED")
    notes: Mapped[str | None] = mapped_column(String(500))

    __table_args__ = (
        UniqueConstraint("hospital_id", "resource_code"),
        CheckConstraint("total_capacity >= 0 AND out_of_service >= 0 AND occupied >= 0 AND reserved >= 0",
                        name="non_negative"),
        CheckConstraint("occupied + reserved + out_of_service <= total_capacity", name="no_over_allocation"),
        CheckConstraint("total_capacity <= 100000", name="sane_capacity"),
        CheckConstraint("verification_status IN ('SELF_REPORTED','HOSPITAL_VERIFIED','AUDITED')",
                        name="verification_valid"),
    )


class FreshnessPolicy(Base, UUIDPk, Timestamps):
    """Per-hospital override of the freshness threshold for a resource type."""

    __tablename__ = "freshness_policies"
    hospital_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="CASCADE"),
                                                   nullable=False)
    resource_code: Mapped[str] = mapped_column(String(32), ForeignKey("resource_types.code"), nullable=False)
    max_age_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    __table_args__ = (UniqueConstraint("hospital_id", "resource_code"),
                      CheckConstraint("max_age_minutes BETWEEN 1 AND 10080", name="range"))


class ResourceEvent(Base, UUIDPk):
    """Immutable log of every update attempt (applied, duplicate or rejected)."""

    __tablename__ = "resource_events"
    hospital_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="CASCADE"),
                                                   nullable=False)
    resource_code: Mapped[str] = mapped_column(String(32), nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False)
    source_ref: Mapped[str | None] = mapped_column(String(80))  # user:<id> | integration:<id> | import:<id>
    external_event_id: Mapped[str | None] = mapped_column(String(128))
    status: Mapped[str] = mapped_column(String(16), nullable=False)  # APPLIED | DUPLICATE | REJECTED | OUTDATED
    error_code: Mapped[str | None] = mapped_column(String(48))
    error_message: Mapped[str | None] = mapped_column(Text)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    previous: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    resulting_version: Mapped[int | None] = mapped_column(BigInteger)
    source_timestamp: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        Index("uq_resource_events_dedupe", "hospital_id", "source", "external_event_id", unique=True,
              postgresql_where=text("external_event_id IS NOT NULL AND status IN ('APPLIED','OUTDATED')")),
        Index("ix_resource_events_hospital_time", "hospital_id", "received_at"),
        Index("ix_resource_events_status", "status", "received_at"),
        CheckConstraint("status IN ('APPLIED','DUPLICATE','REJECTED','OUTDATED')", name="status_valid"),
        CheckConstraint("source IN ('PORTAL','API','CSV','HMIS_AGENT','SYSTEM')", name="source_valid"),
    )


class ResourceSnapshot(Base):
    """Hourly roll-up for capacity trends (written by the worker; no patient data)."""

    __tablename__ = "resource_snapshots"
    bucket: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    hospital_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="CASCADE"),
                                                   primary_key=True)
    resource_code: Mapped[str] = mapped_column(String(32), primary_key=True)
    district_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    total_capacity: Mapped[int] = mapped_column(Integer, nullable=False)
    operational_capacity: Mapped[int] = mapped_column(Integer, nullable=False)
    occupied: Mapped[int] = mapped_column(Integer, nullable=False)
    available: Mapped[int] = mapped_column(Integer, nullable=False)
    is_stale: Mapped[bool] = mapped_column(Boolean, nullable=False)


class OutboxEvent(Base):
    """Transactional outbox: written with the business change, published by the worker."""

    __tablename__ = "outbox_events"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    topic: Mapped[str] = mapped_column(String(64), nullable=False)
    hospital_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    district_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[str | None] = mapped_column(Text)

    __table_args__ = (Index("ix_outbox_unpublished", "id", postgresql_where=text("published_at IS NULL")),)
