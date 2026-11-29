from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import BigInteger, Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, func, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..core.db import Base, Timestamps, UUIDPk


class User(Base, UUIDPk, Timestamps):
    __tablename__ = "users"

    phone: Mapped[str | None] = mapped_column(String(16))  # E.164, e.g. +919876543210
    email: Mapped[str | None] = mapped_column(String(254))  # stored lower-cased
    full_name: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    password_hash: Mapped[str | None] = mapped_column(String(255))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="ACTIVE")
    phone_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    mfa_secret_enc: Mapped[str | None] = mapped_column(String(512))
    mfa_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    mfa_last_step: Mapped[int | None] = mapped_column(BigInteger)  # last accepted TOTP time-step (anti-replay)
    failed_login_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_synthetic: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    role_assignments: Mapped[list[RoleAssignment]] = relationship(
        back_populates="user", primaryjoin="and_(User.id==RoleAssignment.user_id, RoleAssignment.revoked_at.is_(None))",
        viewonly=True, lazy="selectin")

    __table_args__ = (
        CheckConstraint("phone IS NOT NULL OR email IS NOT NULL", name="has_identifier"),
        CheckConstraint("status IN ('ACTIVE','DISABLED','PENDING')", name="status_valid"),
        Index("uq_users_phone", "phone", unique=True, postgresql_where=text("phone IS NOT NULL")),
        Index("uq_users_email", "email", unique=True, postgresql_where=text("email IS NOT NULL")),
    )


class RoleAssignment(Base, UUIDPk):
    """A role held by a user, optionally scoped to a hospital (tenant), district or state."""

    __tablename__ = "role_assignments"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"),
                                               nullable=False, index=True)
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    hospital_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("hospitals.id", ondelete="CASCADE"), index=True)
    district_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("districts.id"))
    state_code: Mapped[str | None] = mapped_column(String(4), ForeignKey("states.code"))
    granted_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    user: Mapped[User] = relationship(foreign_keys=[user_id], back_populates="role_assignments")

    __table_args__ = (
        CheckConstraint(
            "(role IN ('HOSPITAL_ADMIN','HOSPITAL_STAFF') AND hospital_id IS NOT NULL AND district_id IS NULL AND state_code IS NULL)"
            " OR (role = 'DISTRICT_AUTHORITY' AND district_id IS NOT NULL AND hospital_id IS NULL AND state_code IS NULL)"
            " OR (role = 'STATE_AUTHORITY' AND state_code IS NOT NULL AND hospital_id IS NULL AND district_id IS NULL)"
            " OR (role IN ('PATIENT','PLATFORM_ADMIN') AND hospital_id IS NULL AND district_id IS NULL AND state_code IS NULL)",
            name="scope_matches_role"),
        Index("uq_role_assignments_active", "user_id", "role",
              text("coalesce(hospital_id::text, district_id::text, state_code, '')"),
              unique=True, postgresql_where=text("revoked_at IS NULL")),
    )


class RefreshToken(Base, UUIDPk):
    """Opaque rotating refresh token. Reuse of a rotated token revokes the whole family."""

    __tablename__ = "refresh_tokens"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"),
                                               nullable=False, index=True)
    family_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    mfa_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    rotated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    user_agent: Mapped[str | None] = mapped_column(String(256))
    ip: Mapped[str | None] = mapped_column(String(64))


class OtpChallenge(Base, UUIDPk):
    """A one-time sign-in code sent to a phone (SMS) or an email address. Only its HMAC is stored."""

    __tablename__ = "otp_challenges"

    phone: Mapped[str | None] = mapped_column(String(16))
    email: Mapped[str | None] = mapped_column(String(254))
    purpose: Mapped[str] = mapped_column(String(24), nullable=False, default="LOGIN")
    code_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        Index("ix_otp_challenges_phone_created", "phone", "created_at"),
        Index("ix_otp_challenges_email_created", "email", "created_at"),
        CheckConstraint("(phone IS NULL) <> (email IS NULL)", name="one_destination"),
    )


class UserIdentity(Base, UUIDPk):
    """An external sign-in identity (OAuth 2.0 / OpenID Connect) linked to a patient account."""

    __tablename__ = "user_identities"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"),
                                               nullable=False, index=True)
    provider: Mapped[str] = mapped_column(String(16), nullable=False)  # google
    subject: Mapped[str] = mapped_column(String(255), nullable=False)  # the provider's stable user id ("sub")
    email: Mapped[str | None] = mapped_column(String(254))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint("provider IN ('google')", name="provider_valid"),
        Index("uq_user_identities_provider_subject", "provider", "subject", unique=True),
    )
