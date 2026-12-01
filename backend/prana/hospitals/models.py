from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from geoalchemy2 import Geography
from sqlalchemy import (
    Boolean,
    CheckConstraint,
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

HOSPITAL_TYPES = (
    "MEDICAL_COLLEGE", "SUPER_SPECIALTY", "DISTRICT_HOSPITAL", "SUB_DISTRICT_HOSPITAL",
    "COMMUNITY_HEALTH_CENTRE", "PRIMARY_HEALTH_CENTRE", "MULTI_SPECIALTY", "NURSING_HOME", "CLINIC", "OTHER",
)
OWNERSHIP_TYPES = ("PUBLIC", "PRIVATE", "CHARITABLE", "ARMED_FORCES", "PUBLIC_PRIVATE_PARTNERSHIP", "OTHER")
VERIFICATION_STATUSES = ("PENDING", "UNDER_REVIEW", "VERIFIED", "REJECTED", "SUSPENDED")
SERVICE_STATUSES = ("AVAILABLE", "LIMITED", "UNAVAILABLE")


def _in(col: str, values: tuple[str, ...]) -> str:
    return f"{col} IN (" + ",".join(f"'{v}'" for v in values) + ")"


class Hospital(Base, UUIDPk, Timestamps):
    """A healthcare facility. Each hospital is an isolated tenant."""

    __tablename__ = "hospitals"

    code: Mapped[str] = mapped_column(String(24), nullable=False, unique=True)  # e.g. JK-JMU-0007
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    registration_number: Mapped[str | None] = mapped_column(String(80))
    hfr_id: Mapped[str | None] = mapped_column(String(32))  # ABDM Health Facility Registry id, when onboarded
    hospital_type: Mapped[str] = mapped_column(String(32), nullable=False)
    ownership: Mapped[str] = mapped_column(String(32), nullable=False)
    address_line: Mapped[str] = mapped_column(String(300), nullable=False)
    city: Mapped[str] = mapped_column(String(120), nullable=False)
    pincode: Mapped[str | None] = mapped_column(String(6))
    state_code: Mapped[str] = mapped_column(String(4), ForeignKey("states.code"), nullable=False)
    district_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("districts.id"), nullable=False,
                                                   index=True)
    location = mapped_column(Geography(geometry_type="POINT", srid=4326, spatial_index=True), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(20))
    emergency_phone: Mapped[str | None] = mapped_column(String(20))
    email: Mapped[str | None] = mapped_column(String(254))
    website: Mapped[str | None] = mapped_column(String(300))
    is_24x7: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    operating_hours: Mapped[dict[str, Any] | None] = mapped_column(JSONB)  # {"mon": [["09:00","17:00"]], ...}
    verification_status: Mapped[str] = mapped_column(String(16), nullable=False, default="PENDING")
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    verified_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    is_synthetic: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # The OpenStreetMap listing this registration claims (directory_facilities). Linked to it once verified.
    claimed_directory_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("directory_facilities.id", ondelete="SET NULL"))
    # What the hospital chooses to publish beyond the platform minimum. See hospitals/publication.py.
    publication: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict,
                                                        server_default=text("'{}'::jsonb"))

    __table_args__ = (
        CheckConstraint(_in("hospital_type", HOSPITAL_TYPES), name="type_valid"),
        CheckConstraint(_in("ownership", OWNERSHIP_TYPES), name="ownership_valid"),
        CheckConstraint(_in("verification_status", VERIFICATION_STATUSES), name="verification_valid"),
        CheckConstraint("pincode IS NULL OR pincode ~ '^[1-9][0-9]{5}$'", name="pincode_valid"),
        Index("uq_hospitals_registration", "state_code", "registration_number", unique=True,
              postgresql_where=text("registration_number IS NOT NULL")),
        Index("ix_hospitals_verification", "verification_status"),
    )


class HospitalVerification(Base, UUIDPk):
    """History of verification decisions (evidence + reviewer)."""

    __tablename__ = "hospital_verifications"
    hospital_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="CASCADE"),
                                                   nullable=False, index=True)
    from_status: Mapped[str | None] = mapped_column(String(16))
    to_status: Mapped[str] = mapped_column(String(16), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    evidence: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    decided_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class Specialty(Base):
    """Medical specialty catalogue (codes are stable identifiers used by matching)."""

    __tablename__ = "specialties"
    code: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=100)


class ServiceType(Base):
    """Facility/service capability catalogue (blood bank, laboratory, emergency department, …)."""

    __tablename__ = "service_types"
    code: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    category: Mapped[str] = mapped_column(String(24), nullable=False)  # SUPPORT | CLINICAL | EMERGENCY
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=100)

    __table_args__ = (CheckConstraint("category IN ('SUPPORT','CLINICAL','EMERGENCY')", name="category_valid"),)


class Department(Base, UUIDPk, Timestamps):
    __tablename__ = "departments"
    hospital_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="CASCADE"),
                                                   nullable=False, index=True)
    specialty_code: Mapped[str] = mapped_column(String(32), ForeignKey("specialties.code"), nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(20))
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    __table_args__ = (UniqueConstraint("hospital_id", "name"),)


class HospitalService(Base, UUIDPk, Timestamps):
    """A capability the hospital offers, with its current operational status (distinct from inventory)."""

    __tablename__ = "hospital_services"
    hospital_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="CASCADE"),
                                                   nullable=False, index=True)
    service_code: Mapped[str] = mapped_column(String(32), ForeignKey("service_types.code"), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="AVAILABLE")
    is_24x7: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    notes: Mapped[str | None] = mapped_column(String(500))
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="PORTAL")
    reported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    reported_by: Mapped[str | None] = mapped_column(String(80))

    __table_args__ = (
        UniqueConstraint("hospital_id", "service_code"),
        CheckConstraint(_in("status", SERVICE_STATUSES), name="status_valid"),
    )
