from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Integer, String, func, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from ..core.db import Base, Timestamps, UUIDPk

CONSENT_PURPOSES = ("TERMS_OF_SERVICE", "LOCATION_FOR_SEARCH", "SHARE_WITH_HOSPITAL", "SMS_NOTIFICATIONS")


class PatientProfile(Base, Timestamps):
    """Minimal patient profile — only what referral coordination needs. Everything optional except name."""

    __tablename__ = "patient_profiles"
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"),
                                               primary_key=True)
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    year_of_birth: Mapped[int | None] = mapped_column(Integer)
    gender: Mapped[str | None] = mapped_column(String(16))
    preferred_language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    home_district_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("districts.id"))
    emergency_contact_phone: Mapped[str | None] = mapped_column(String(16))
    abha_address: Mapped[str | None] = mapped_column(String(64))  # only after an authorised ABDM link flow

    __table_args__ = (
        CheckConstraint("year_of_birth IS NULL OR year_of_birth BETWEEN 1900 AND 2100", name="yob_range"),
        CheckConstraint("gender IS NULL OR gender IN ('FEMALE','MALE','OTHER','UNDISCLOSED')", name="gender_valid"),
    )


class ConsentRecord(Base, UUIDPk):
    """Append-style consent ledger: a withdrawal closes a grant; a new grant creates a new row."""

    __tablename__ = "consent_records"
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"),
                                               nullable=False)
    purpose: Mapped[str] = mapped_column(String(32), nullable=False)
    policy_version: Mapped[str] = mapped_column(String(16), nullable=False)
    granted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    withdrawn_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    recipient_hospital_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id"))
    channel: Mapped[str] = mapped_column(String(16), nullable=False, default="WEB")

    __table_args__ = (
        CheckConstraint("purpose IN ('TERMS_OF_SERVICE','LOCATION_FOR_SEARCH','SHARE_WITH_HOSPITAL','SMS_NOTIFICATIONS')",
                        name="purpose_valid"),
        Index("uq_consent_active", "user_id", "purpose", text("coalesce(recipient_hospital_id::text, '')"),
              unique=True, postgresql_where=text("withdrawn_at IS NULL")),
    )
