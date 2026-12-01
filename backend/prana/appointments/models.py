from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import CheckConstraint, Date, DateTime, ForeignKey, Index, Integer, String, func, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from ..core.db import Base, Timestamps, UUIDPk

APPOINTMENT_STATUSES = ("REQUESTED", "CONFIRMED", "DECLINED", "CANCELLED", "CHECKED_IN", "COMPLETED", "NO_SHOW")
OPEN_STATUSES = ("REQUESTED", "CONFIRMED", "CHECKED_IN")
SESSIONS = ("MORNING", "AFTERNOON")


class Appointment(Base, UUIDPk, Timestamps):
    """An outpatient (OPD) visit the patient asked for. Only the hospital confirms it, with a time and a token."""

    __tablename__ = "appointments"
    reference: Mapped[str] = mapped_column(String(16), nullable=False, unique=True)  # e.g. AP-7K3QX9
    patient_user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"),
                                                       nullable=False, index=True)
    hospital_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="CASCADE"),
                                                   nullable=False)
    department_id: Mapped[uuid.UUID | None] = mapped_column(  # None = general OPD
        UUID(as_uuid=True), ForeignKey("departments.id", ondelete="SET NULL"))
    visit_date: Mapped[date] = mapped_column(Date, nullable=False)
    session: Mapped[str] = mapped_column(String(16), nullable=False)
    reason: Mapped[str | None] = mapped_column(String(500))
    contact_phone: Mapped[str] = mapped_column(String(16), nullable=False)
    consent_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("consent_records.id"), nullable=False)
    client_request_id: Mapped[str | None] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="REQUESTED")
    token_number: Mapped[int | None] = mapped_column(Integer)
    scheduled_time: Mapped[str | None] = mapped_column(String(5))  # "10:30", set by the hospital
    hospital_note: Mapped[str | None] = mapped_column(String(500))
    responded_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint("status IN ('REQUESTED','CONFIRMED','DECLINED','CANCELLED','CHECKED_IN','COMPLETED','NO_SHOW')",
                        name="status_valid"),
        CheckConstraint("session IN ('MORNING','AFTERNOON')", name="session_valid"),
        CheckConstraint("token_number IS NULL OR token_number > 0", name="token_positive"),
        CheckConstraint("scheduled_time IS NULL OR scheduled_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'",
                        name="time_format"),
        CheckConstraint("status NOT IN ('CONFIRMED','CHECKED_IN','COMPLETED') OR token_number IS NOT NULL",
                        name="confirmed_has_token"),
        Index("ix_appointments_hospital_day", "hospital_id", "visit_date", "status"),
        Index("uq_appointments_token", "hospital_id", "visit_date",
              text("coalesce(department_id::text, '')"), "token_number", unique=True,
              postgresql_where=text("token_number IS NOT NULL")),
        Index("uq_appointments_client_request", "patient_user_id", "client_request_id", unique=True,
              postgresql_where=text("client_request_id IS NOT NULL")),
    )


class FamilyContact(Base, UUIDPk):
    """Someone the patient wants told when they send an urgent or emergency request (the old "family circle")."""

    __tablename__ = "family_contacts"
    patient_user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"),
                                                       nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    phone: Mapped[str] = mapped_column(String(16), nullable=False)
    relation: Mapped[str | None] = mapped_column(String(40))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (Index("uq_family_contacts_phone", "patient_user_id", "phone", unique=True),)
