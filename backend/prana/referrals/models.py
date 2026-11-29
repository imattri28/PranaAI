from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, Text, func
from sqlalchemy.dialects.postgresql import ARRAY, UUID
from sqlalchemy.orm import Mapped, mapped_column

from ..core.db import Base, Timestamps, UUIDPk

REFERRAL_STATUSES = ("SUBMITTED", "ACKNOWLEDGED", "CONFIRMED", "DECLINED", "EXPIRED", "CANCELLED")
TERMINAL_STATUSES = ("CONFIRMED", "DECLINED", "EXPIRED", "CANCELLED")
URGENCIES = ("ROUTINE", "URGENT", "EMERGENCY")


class ReferralRequest(Base, UUIDPk, Timestamps):
    """A patient's request that a hospital confirm it can receive them. Never reserves a bed by itself."""

    __tablename__ = "referral_requests"
    reference: Mapped[str] = mapped_column(String(16), nullable=False, unique=True)  # human code, e.g. PR-7K3QX9
    patient_user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"),
                                                       nullable=False, index=True)
    hospital_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="CASCADE"),
                                                   nullable=False)
    specialty_code: Mapped[str | None] = mapped_column(String(32), ForeignKey("specialties.code"))
    required_resources: Mapped[list[str]] = mapped_column(ARRAY(String(32)), nullable=False, default=list)
    required_services: Mapped[list[str]] = mapped_column(ARRAY(String(32)), nullable=False, default=list)
    urgency: Mapped[str] = mapped_column(String(16), nullable=False, default="ROUTINE")
    patient_note: Mapped[str | None] = mapped_column(String(1000))  # patient-entered, minimum necessary
    contact_phone: Mapped[str] = mapped_column(String(16), nullable=False)
    consent_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("consent_records.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="SUBMITTED")
    hospital_note: Mapped[str | None] = mapped_column(String(1000))
    decline_reason: Mapped[str | None] = mapped_column(String(48))
    responded_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (
        CheckConstraint("status IN ('SUBMITTED','ACKNOWLEDGED','CONFIRMED','DECLINED','EXPIRED','CANCELLED')",
                        name="status_valid"),
        CheckConstraint("urgency IN ('ROUTINE','URGENT','EMERGENCY')", name="urgency_valid"),
        CheckConstraint("status <> 'DECLINED' OR decline_reason IS NOT NULL", name="decline_has_reason"),
        Index("ix_referrals_hospital_status", "hospital_id", "status", "created_at"),
        Index("ix_referrals_open_expiry", "expires_at"),
    )


class ReferralEvent(Base, UUIDPk):
    __tablename__ = "referral_events"
    referral_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True),
                                                   ForeignKey("referral_requests.id", ondelete="CASCADE"),
                                                   nullable=False, index=True)
    from_status: Mapped[str | None] = mapped_column(String(16))
    to_status: Mapped[str] = mapped_column(String(16), nullable=False)
    actor: Mapped[str] = mapped_column(String(80), nullable=False)  # user:<id> | system
    note: Mapped[str | None] = mapped_column(Text)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
