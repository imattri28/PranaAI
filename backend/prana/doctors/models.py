from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import Boolean, CheckConstraint, Date, DateTime, ForeignKey, Index, String, Text, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from ..core.db import Base, Timestamps, UUIDPk

SHIFT_KINDS = ("ON_DUTY", "ON_CALL", "EMERGENCY_COVER", "LEAVE", "UNAVAILABLE")
SHIFT_STATUSES = ("SCHEDULED", "CONFIRMED", "CANCELLED")


class Doctor(Base, UUIDPk, Timestamps):
    """A healthcare professional. Registration number is unique per issuing council."""

    __tablename__ = "doctors"
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    registration_number: Mapped[str] = mapped_column(String(64), nullable=False)
    registration_council: Mapped[str] = mapped_column(String(80), nullable=False, default="J&K Medical Council")
    hpr_id: Mapped[str | None] = mapped_column(String(32))  # ABDM Healthcare Professionals Registry id
    specialty_code: Mapped[str] = mapped_column(String(32), ForeignKey("specialties.code"), nullable=False)
    qualification: Mapped[str | None] = mapped_column(String(200))
    phone: Mapped[str | None] = mapped_column(String(20))  # visible to hospital users only
    email: Mapped[str | None] = mapped_column(String(254))
    verification_status: Mapped[str] = mapped_column(String(16), nullable=False, default="PENDING")
    created_by_hospital_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id"))
    is_synthetic: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    __table_args__ = (
        UniqueConstraint("registration_council", "registration_number"),
        CheckConstraint("verification_status IN ('PENDING','VERIFIED','REJECTED')", name="verification_valid"),
    )


class DoctorAssignment(Base, UUIDPk, Timestamps):
    """Links a doctor to a hospital (and optionally a department). A doctor may serve several hospitals."""

    __tablename__ = "doctor_assignments"
    doctor_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("doctors.id", ondelete="CASCADE"),
                                                 nullable=False, index=True)
    hospital_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="CASCADE"),
                                                   nullable=False, index=True)
    department_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True),
                                                            ForeignKey("departments.id", ondelete="SET NULL"))
    designation: Mapped[str | None] = mapped_column(String(120))
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    start_date: Mapped[date | None] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)

    __table_args__ = (
        Index("uq_doctor_assignments_active", "doctor_id", "hospital_id", unique=True,
              postgresql_where=text("is_active")),
    )


class DutyShift(Base, UUIDPk, Timestamps):
    """A scheduled duty window. ``status=CONFIRMED`` means hospital staff confirmed it actually holds."""

    __tablename__ = "duty_shifts"
    hospital_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="CASCADE"),
                                                   nullable=False)
    doctor_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("doctors.id", ondelete="CASCADE"),
                                                 nullable=False)
    department_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True),
                                                            ForeignKey("departments.id", ondelete="SET NULL"))
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="SCHEDULED")
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="PORTAL")
    confirmed_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    notes: Mapped[str | None] = mapped_column(Text)

    __table_args__ = (
        CheckConstraint("ends_at > starts_at", name="window_valid"),
        CheckConstraint("ends_at - starts_at <= interval '7 days'", name="window_max"),
        CheckConstraint("kind IN ('ON_DUTY','ON_CALL','EMERGENCY_COVER','LEAVE','UNAVAILABLE')", name="kind_valid"),
        CheckConstraint("status IN ('SCHEDULED','CONFIRMED','CANCELLED')", name="status_valid"),
        CheckConstraint("(status = 'CONFIRMED') = (confirmed_at IS NOT NULL)", name="confirmation_consistent"),
        Index("ix_duty_shifts_hospital_window", "hospital_id", "starts_at", "ends_at"),
        Index("ix_duty_shifts_doctor_window", "doctor_id", "starts_at"),
    )
