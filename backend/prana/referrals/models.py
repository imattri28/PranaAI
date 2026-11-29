from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, String, Text, func, text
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

    # Structured intake the patient chose to send (symptoms, model extraction, red flags). Optional.
    assessment_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("symptom_assessments.id", ondelete="SET NULL"))
    # Client-generated key so a retried submission never creates a second request.
    client_request_id: Mapped[str | None] = mapped_column(String(64))

    # Bed hold: the patient may ASK for one; only a hospital user can place it, when confirming.
    # Placing it increments `reserved` on that resource; releasing (or expiry) decrements it again.
    bed_hold_requested: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False,
                                                     server_default=text("false"))
    held_resource_code: Mapped[str | None] = mapped_column(String(32), ForeignKey("resource_types.code"))
    bed_held_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    bed_hold_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    bed_hold_released_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    bed_hold_release_reason: Mapped[str | None] = mapped_column(String(16))

    __table_args__ = (
        CheckConstraint("status IN ('SUBMITTED','ACKNOWLEDGED','CONFIRMED','DECLINED','EXPIRED','CANCELLED')",
                        name="status_valid"),
        CheckConstraint("urgency IN ('ROUTINE','URGENT','EMERGENCY')", name="urgency_valid"),
        CheckConstraint("status <> 'DECLINED' OR decline_reason IS NOT NULL", name="decline_has_reason"),
        Index("ix_referrals_hospital_status", "hospital_id", "status", "created_at"),
        Index("ix_referrals_open_expiry", "expires_at"),
        CheckConstraint("held_resource_code IS NULL OR status = 'CONFIRMED'", name="hold_only_when_confirmed"),
        CheckConstraint("held_resource_code IS NULL OR (bed_held_at IS NOT NULL AND bed_hold_expires_at IS NOT NULL)",
                        name="hold_has_times"),
        CheckConstraint("bed_hold_release_reason IS NULL OR bed_hold_release_reason IN "
                        "('ARRIVED','RELEASED','EXPIRED','NO_SHOW')", name="hold_release_reason_valid"),
        Index("uq_referrals_client_request", "patient_user_id", "client_request_id", unique=True,
              postgresql_where=text("client_request_id IS NOT NULL")),
        Index("ix_referrals_active_holds", "bed_hold_expires_at",
              postgresql_where=text("held_resource_code IS NOT NULL AND bed_hold_released_at IS NULL")),
    )


EVENT_KINDS = ("STATUS", "CONTACTED", "INFO_REQUESTED", "NOTE", "BED_HELD", "BED_RELEASED")


class ReferralEvent(Base, UUIDPk):
    __tablename__ = "referral_events"
    __table_args__ = (CheckConstraint("kind IN ('STATUS','CONTACTED','INFO_REQUESTED','NOTE','BED_HELD','BED_RELEASED')",
                                      name="kind_valid"),)
    referral_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True),
                                                   ForeignKey("referral_requests.id", ondelete="CASCADE"),
                                                   nullable=False, index=True)
    from_status: Mapped[str | None] = mapped_column(String(16))
    to_status: Mapped[str] = mapped_column(String(16), nullable=False)
    actor: Mapped[str] = mapped_column(String(80), nullable=False)  # user:<id> | system
    # STATUS (a transition) or a hospital action that does not change status.
    kind: Mapped[str] = mapped_column(String(16), nullable=False, default="STATUS", server_default="STATUS")
    note: Mapped[str | None] = mapped_column(Text)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
