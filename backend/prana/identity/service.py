"""Identity: patient OTP login, staff password + TOTP MFA login, rotating refresh tokens, invitations."""

from __future__ import annotations

import logging
import re
import secrets
import uuid
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..audit import service as audit
from ..core.config import get_settings
from ..core.context import current_client_ip
from ..core.errors import AppError, Conflict, NotAuthenticated, NotFound, PermissionDenied, ValidationFailed
from ..core.rbac import PRIVILEGED_ROLES, Principal, Role
from ..core.security import (
    create_jwt,
    decode_jwt,
    decrypt_field,
    encrypt_field,
    hash_password,
    hmac_hex,
    new_opaque_token,
    new_totp_secret,
    password_needs_rehash,
    sha256_hex,
    totp_uri,
    utcnow,
    validate_password_strength,
    verify_password,
    verify_totp,
)
from ..notifications.providers import DeliveryError, email_provider, sms_provider
from .models import OtpChallenge, RefreshToken, RoleAssignment, User

log = logging.getLogger("prana.identity")

_IN_MOBILE = re.compile(r"^[6-9]\d{9}$")
TERMS_POLICY_VERSION = "2026-11"


def normalise_phone(raw: str) -> str:
    """Normalise an Indian mobile number to E.164 (+91XXXXXXXXXX)."""
    digits = re.sub(r"[^\d+]", "", raw or "")
    if digits.startswith("+91"):
        digits = digits[3:]
    elif digits.startswith("0091"):
        digits = digits[4:]
    elif digits.startswith("91") and len(digits) == 12:
        digits = digits[2:]
    elif digits.startswith("0") and len(digits) == 11:
        digits = digits[1:]
    if not _IN_MOBILE.match(digits):
        raise ValidationFailed("Enter a valid 10-digit Indian mobile number", code="PHONE_INVALID")
    return "+91" + digits


def normalise_email(raw: str) -> str:
    return (raw or "").strip().lower()


@dataclass
class IssuedTokens:
    access_token: str
    refresh_token: str
    expires_in: int
    user: User
    mfa_verified: bool


# ------------------------------------------------------------------ token issuance
def _issue(db: Session, user: User, *, mfa_verified: bool, family_id: uuid.UUID | None = None,
           user_agent: str | None = None) -> IssuedTokens:
    s = get_settings()
    raw_refresh = new_opaque_token()
    db.add(RefreshToken(
        user_id=user.id, family_id=family_id or uuid.uuid4(), token_hash=sha256_hex(raw_refresh),
        mfa_verified=mfa_verified, expires_at=utcnow() + timedelta(seconds=s.refresh_token_ttl_seconds),
        user_agent=(user_agent or "")[:256] or None, ip=current_client_ip(),
    ))
    access = create_jwt(str(user.id), "access", s.access_token_ttl_seconds, {"mfa": mfa_verified})
    return IssuedTokens(access, raw_refresh, s.access_token_ttl_seconds, user, mfa_verified)


def _has_organisation_role(user: User) -> bool:
    """Any role other than PATIENT (hospital staff included). Such accounts must use password (+ TOTP) sign-in,
    never a phone/email code or an external identity provider, whatever the MFA policy is."""
    return any(a.role != Role.PATIENT.value for a in user.role_assignments)


def _is_privileged(user: User) -> bool:
    return any(Role(a.role) in PRIVILEGED_ROLES for a in user.role_assignments)


# ------------------------------------------------------------------ patient OTP
def request_otp(db: Session, phone_raw: str) -> dict:
    s = get_settings()
    phone = normalise_phone(phone_raw)
    now = utcnow()
    latest = db.execute(select(OtpChallenge).where(OtpChallenge.phone == phone)
                        .order_by(OtpChallenge.created_at.desc()).limit(1)).scalar_one_or_none()
    if latest and (now - latest.created_at).total_seconds() < s.otp_resend_cooldown_seconds:
        wait = int(s.otp_resend_cooldown_seconds - (now - latest.created_at).total_seconds()) + 1
        raise AppError("Please wait before requesting another code", code="OTP_COOLDOWN", status_code=429,
                       details={"retry_after": wait}, headers={"Retry-After": str(wait)})
    # Invalidate older unconsumed challenges for this phone.
    db.execute(update(OtpChallenge).where(OtpChallenge.phone == phone, OtpChallenge.consumed_at.is_(None))
               .values(consumed_at=now))
    code = f"{secrets.randbelow(10 ** 6):06d}"
    db.add(OtpChallenge(phone=phone, purpose="LOGIN", code_hash=hmac_hex(code, "otp"), max_attempts=s.otp_max_attempts,
                        created_at=now, expires_at=now + timedelta(seconds=s.otp_ttl_seconds)))
    try:
        channel = sms_provider().send(phone, f"{code} is your Prana AI verification code. It expires in "
                                             f"{s.otp_ttl_seconds // 60} minutes. Do not share it.",
                                      template_id=s.msg91_otp_template_id, variables={"otp": code})
    except DeliveryError as exc:
        db.rollback()
        log.error("otp_delivery_failed", extra={"error": str(exc), "phone_last4": phone[-4:]})
        raise AppError("We could not send the verification code. Please try again.", code="OTP_DELIVERY_FAILED",
                       status_code=503) from exc
    db.commit()
    # "sent" is true only when a real SMS gateway accepted the message. The console provider sends nothing.
    delivered = channel != "console"
    out: dict = {"sent": delivered, "delivery": "sms" if delivered else "development_log",
                 "expires_in": s.otp_ttl_seconds, "resend_after": s.otp_resend_cooldown_seconds}
    if not delivered and s.otp_dev_echo and s.env == "development":
        out["dev_code"] = code  # DEVELOPMENT ONLY (see Settings.otp_dev_echo)
    return out


def verify_otp(db: Session, phone_raw: str, code: str, *, full_name: str | None, accept_terms: bool,
               user_agent: str | None) -> tuple[IssuedTokens, bool]:
    phone = normalise_phone(phone_raw)
    now = utcnow()
    ch = db.execute(select(OtpChallenge).where(OtpChallenge.phone == phone, OtpChallenge.consumed_at.is_(None))
                    .order_by(OtpChallenge.created_at.desc()).limit(1).with_for_update()).scalar_one_or_none()
    if ch is None or ch.expires_at <= now:
        raise ValidationFailed("The code has expired. Request a new one.", code="OTP_EXPIRED")
    if ch.attempts >= ch.max_attempts:
        ch.consumed_at = now
        db.commit()
        raise ValidationFailed("Too many incorrect attempts. Request a new code.", code="OTP_ATTEMPTS_EXCEEDED")
    if not secrets.compare_digest(ch.code_hash, hmac_hex((code or "").strip(), "otp")):
        ch.attempts += 1
        db.commit()
        raise ValidationFailed("Incorrect code", code="OTP_INVALID",
                               details={"attempts_left": max(ch.max_attempts - ch.attempts, 0)})
    ch.consumed_at = now

    user = db.execute(select(User).where(User.phone == phone)).scalar_one_or_none()
    created = False
    if user is None:
        if not accept_terms:
            db.commit()  # consume the code; the client must restart with consent
            raise ValidationFailed("Please accept the terms and privacy policy to create an account",
                                   code="TERMS_REQUIRED")
        name = (full_name or "").strip()
        if not (2 <= len(name) <= 160):
            db.commit()
            raise ValidationFailed("Please enter your name", code="NAME_REQUIRED")
        from ..patients.models import ConsentRecord, PatientProfile

        user = User(phone=phone, full_name=name, phone_verified_at=now, status="ACTIVE")
        db.add(user)
        db.flush()
        db.add(RoleAssignment(user_id=user.id, role=Role.PATIENT.value))
        db.add(PatientProfile(user_id=user.id, full_name=name))
        db.add(ConsentRecord(user_id=user.id, purpose="TERMS_OF_SERVICE", policy_version=TERMS_POLICY_VERSION))
        created = True
        audit.record(db, action="patient.registered", entity_type="user", entity_id=user.id, actor_type="SYSTEM",
                     after={"phone_last4": phone[-4:]})
    elif user.status != "ACTIVE":
        db.commit()
        raise NotAuthenticated("This account is disabled", code="ACCOUNT_DISABLED")
    user.phone_verified_at = user.phone_verified_at or now
    user.last_login_at = now
    db.flush()
    db.refresh(user)
    if _has_organisation_role(user):
        # Staff and authority accounts must use password + MFA, never phone OTP alone.
        db.commit()
        raise PermissionDenied("Use Hospital & authority sign-in for this account", code="STAFF_LOGIN_REQUIRED")
    tokens = _issue(db, user, mfa_verified=False, user_agent=user_agent)
    db.commit()
    return tokens, created


# ------------------------------------------------------------------ staff password login
def _check_portal(db: Session, user: User, portal: str | None) -> None:
    """Platform operators sign in only on /platform-admin/login; everyone else only on the organisation page."""
    if portal is None:
        return
    is_operator = any(a.role == Role.PLATFORM_ADMIN.value for a in user.role_assignments)
    if portal == "platform" and not is_operator:
        audit.record(db, action="user.login_wrong_portal", entity_type="user", entity_id=user.id,
                     actor_type="SYSTEM", meta={"portal": portal})
        db.commit()
        raise PermissionDenied("This sign-in is for platform operators only. Use Hospital & authority sign-in.",
                               code="USE_ORGANISATION_SIGN_IN")
    if portal == "organisation" and is_operator:
        audit.record(db, action="user.login_wrong_portal", entity_type="user", entity_id=user.id,
                     actor_type="SYSTEM", meta={"portal": portal})
        db.commit()
        raise PermissionDenied("Platform operator accounts use the separate platform administration sign-in.",
                               code="USE_PLATFORM_SIGN_IN")


def password_login(db: Session, email_raw: str, password: str, *, user_agent: str | None,
                   portal: str | None = None) -> IssuedTokens | str:
    """Returns tokens, or an MFA challenge token (str) when TOTP is enabled."""
    s = get_settings()
    email = normalise_email(email_raw)
    now = utcnow()
    user = db.execute(select(User).where(User.email == email).with_for_update()).scalar_one_or_none()
    if user is not None and user.locked_until and user.locked_until > now:
        raise NotAuthenticated("Account temporarily locked after repeated failures. Try again later.",
                               code="ACCOUNT_LOCKED")
    ok = verify_password(password, user.password_hash if user else None)
    if user is None or not ok:
        if user is not None:
            user.failed_login_count += 1
            if user.failed_login_count >= s.max_failed_logins:
                user.locked_until = now + timedelta(seconds=s.lockout_seconds)
                user.failed_login_count = 0
                audit.record(db, action="user.locked", entity_type="user", entity_id=user.id, actor_type="SYSTEM")
            db.commit()
        raise NotAuthenticated("Incorrect email or password", code="INVALID_CREDENTIALS")
    if user.status != "ACTIVE":
        raise NotAuthenticated("This account is not active", code="ACCOUNT_DISABLED")
    _check_portal(db, user, portal)
    user.failed_login_count = 0
    user.locked_until = None
    if password_needs_rehash(user.password_hash or ""):
        user.password_hash = hash_password(password)
    if user.mfa_enabled:
        db.commit()
        return create_jwt(str(user.id), "mfa_challenge", s.mfa_challenge_ttl_seconds)
    user.last_login_at = now
    tokens = _issue(db, user, mfa_verified=False, user_agent=user_agent)
    audit.record(db, action="user.login", entity_type="user", entity_id=user.id,
                 principal=Principal(user_id=user.id), meta={"mfa": False})
    db.commit()
    return tokens


def complete_mfa_login(db: Session, challenge: str, code: str, *, user_agent: str | None) -> IssuedTokens:
    claims = decode_jwt(challenge, "mfa_challenge")
    if claims is None:
        raise NotAuthenticated("The sign-in session expired. Please sign in again.", code="MFA_CHALLENGE_INVALID")
    user = db.get(User, uuid.UUID(claims["sub"]))
    if user is None or user.status != "ACTIVE" or not user.mfa_enabled or not user.mfa_secret_enc:
        raise NotAuthenticated("The sign-in session expired. Please sign in again.", code="MFA_CHALLENGE_INVALID")
    secret = decrypt_field(user.mfa_secret_enc)
    step = verify_totp(secret, code, user.mfa_last_step) if secret else None
    if step is None:
        raise NotAuthenticated("Incorrect or already used authentication code", code="MFA_CODE_INVALID")
    user.mfa_last_step = step
    user.last_login_at = utcnow()
    tokens = _issue(db, user, mfa_verified=True, user_agent=user_agent)
    audit.record(db, action="user.login", entity_type="user", entity_id=user.id,
                 principal=Principal(user_id=user.id), meta={"mfa": True})
    db.commit()
    return tokens


def start_mfa_enrolment(db: Session, principal: Principal) -> dict:
    user = db.get(User, principal.user_id)
    assert user is not None
    if user.mfa_enabled:
        raise Conflict("Multi-factor authentication is already enabled", code="MFA_ALREADY_ENABLED")
    secret = new_totp_secret()
    user.mfa_secret_enc = encrypt_field(secret)
    db.commit()
    return {"secret": secret, "otpauth_uri": totp_uri(secret, user.email or user.phone or str(user.id))}


def activate_mfa(db: Session, principal: Principal, code: str, *, user_agent: str | None) -> IssuedTokens:
    user = db.get(User, principal.user_id)
    assert user is not None
    secret = decrypt_field(user.mfa_secret_enc or "")
    if user.mfa_enabled or not secret:
        raise Conflict("Start enrolment first", code="MFA_NOT_PENDING")
    step = verify_totp(secret, code)
    if step is None:
        raise ValidationFailed("Incorrect authentication code", code="MFA_CODE_INVALID")
    user.mfa_enabled, user.mfa_last_step = True, step
    # Existing sessions were not MFA-verified: revoke them and issue a fresh verified session.
    db.execute(update(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
               .values(revoked_at=utcnow()))
    tokens = _issue(db, user, mfa_verified=True, user_agent=user_agent)
    audit.record(db, action="user.mfa_enabled", entity_type="user", entity_id=user.id, principal=principal)
    db.commit()
    return tokens


# ------------------------------------------------------------------ refresh / logout
def refresh(db: Session, raw_refresh: str | None, *, user_agent: str | None) -> IssuedTokens:
    if not raw_refresh:
        raise NotAuthenticated("Session expired. Please sign in again.", code="REFRESH_INVALID")
    now = utcnow()
    rt = db.execute(select(RefreshToken).where(RefreshToken.token_hash == sha256_hex(raw_refresh))
                    .with_for_update()).scalar_one_or_none()
    if rt is None:
        raise NotAuthenticated("Session expired. Please sign in again.", code="REFRESH_INVALID")
    if rt.rotated_at is not None or rt.revoked_at is not None:
        # Reuse of a rotated token => likely theft. Kill the whole family.
        db.execute(update(RefreshToken).where(RefreshToken.family_id == rt.family_id, RefreshToken.revoked_at.is_(None))
                   .values(revoked_at=now))
        audit.record(db, action="session.refresh_reuse_detected", entity_type="user", entity_id=rt.user_id,
                     actor_type="SYSTEM", meta={"family_id": str(rt.family_id)})
        db.commit()
        raise NotAuthenticated("Session expired. Please sign in again.", code="REFRESH_REUSED")
    if rt.expires_at <= now:
        raise NotAuthenticated("Session expired. Please sign in again.", code="REFRESH_EXPIRED")
    user = db.get(User, rt.user_id)
    if user is None or user.status != "ACTIVE":
        raise NotAuthenticated("This account is not active", code="ACCOUNT_DISABLED")
    rt.rotated_at = now
    tokens = _issue(db, user, mfa_verified=rt.mfa_verified, family_id=rt.family_id, user_agent=user_agent)
    db.commit()
    return tokens


def logout(db: Session, raw_refresh: str | None, *, everywhere: bool, principal: Principal | None) -> None:
    now = utcnow()
    if everywhere and principal and principal.user_id:
        db.execute(update(RefreshToken).where(RefreshToken.user_id == principal.user_id,
                                              RefreshToken.revoked_at.is_(None)).values(revoked_at=now))
    elif raw_refresh:
        rt = db.execute(select(RefreshToken).where(RefreshToken.token_hash == sha256_hex(raw_refresh))
                        ).scalar_one_or_none()
        if rt is not None:
            db.execute(update(RefreshToken).where(RefreshToken.family_id == rt.family_id,
                                                  RefreshToken.revoked_at.is_(None)).values(revoked_at=now))
    db.commit()


# ------------------------------------------------------------------ staff accounts & invitations
def create_staff_user(db: Session, *, actor: Principal, email: str, full_name: str, role: Role,
                      hospital_id: uuid.UUID | None = None, district_id: uuid.UUID | None = None,
                      state_code: str | None = None, phone: str | None = None) -> tuple[User, str]:
    """Create (or re-use) an account and grant ``role``. Returns (user, invite_token)."""
    email_n = normalise_email(email)
    if "@" not in email_n:
        raise ValidationFailed("Enter a valid email address", code="EMAIL_INVALID")
    user = db.execute(select(User).where(User.email == email_n)).scalar_one_or_none()
    if user is None:
        user = User(email=email_n, full_name=full_name.strip(), status="PENDING",
                    phone=normalise_phone(phone) if phone else None)
        db.add(user)
        db.flush()
    active = db.execute(select(RoleAssignment).where(
        RoleAssignment.user_id == user.id, RoleAssignment.role == role.value, RoleAssignment.revoked_at.is_(None),
    )).scalars().all()
    if any((a.hospital_id, a.district_id, a.state_code) == (hospital_id, district_id, state_code) for a in active):
        raise Conflict("This person already holds that role", code="ROLE_EXISTS")
    db.add(RoleAssignment(user_id=user.id, role=role.value, hospital_id=hospital_id, district_id=district_id,
                          state_code=state_code, granted_by=actor.user_id))
    audit.record(db, action="role.granted", entity_type="user", entity_id=user.id, principal=actor,
                 hospital_id=hospital_id, after={"role": role.value, "hospital_id": hospital_id,
                                                 "district_id": district_id, "state_code": state_code})
    invite = create_jwt(str(user.id), "invite", 72 * 3600, {"pwd": (user.password_hash or "")[-12:]})
    return user, invite


def send_invite(user: User, invite_token: str, base_url: str) -> str:
    link = f"{base_url.rstrip('/')}/accept-invite?token={invite_token}"
    try:
        email_provider().send(user.email or "", "Your Prana AI account",
                              f"Hello {user.full_name},\n\nAn account has been created for you on Prana AI.\n"
                              f"Set your password within 72 hours: {link}\n\nIf you did not expect this, ignore it.")
    except DeliveryError as exc:
        log.error("invite_delivery_failed", extra={"error": str(exc)})
    return link


def accept_invite(db: Session, token: str, password: str) -> User:
    claims = decode_jwt(token, "invite")
    if claims is None:
        raise ValidationFailed("This invitation link is invalid or has expired", code="INVITE_INVALID")
    user = db.get(User, uuid.UUID(claims["sub"]))
    # Single use: the token embeds a fingerprint of the password hash at issue time.
    if user is None or (user.password_hash or "")[-12:] != claims.get("pwd", ""):
        raise ValidationFailed("This invitation link has already been used", code="INVITE_USED")
    problem = validate_password_strength(password)
    if problem:
        raise ValidationFailed(problem, code="PASSWORD_WEAK")
    user.password_hash = hash_password(password)
    user.status = "ACTIVE"
    user.email_verified_at = user.email_verified_at or utcnow()
    audit.record(db, action="user.invite_accepted", entity_type="user", entity_id=user.id,
                 principal=Principal(user_id=user.id))
    db.commit()
    return user


def change_password(db: Session, principal: Principal, current: str, new: str) -> None:
    user = db.get(User, principal.user_id)
    if user is None or not verify_password(current, user.password_hash):
        raise ValidationFailed("Current password is incorrect", code="INVALID_CREDENTIALS")
    problem = validate_password_strength(new)
    if problem:
        raise ValidationFailed(problem, code="PASSWORD_WEAK")
    user.password_hash = hash_password(new)
    db.execute(update(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
               .values(revoked_at=utcnow()))
    audit.record(db, action="user.password_changed", entity_type="user", entity_id=user.id, principal=principal)
    db.commit()


def revoke_role(db: Session, actor: Principal, assignment_id: uuid.UUID) -> RoleAssignment:
    ra = db.get(RoleAssignment, assignment_id)
    if ra is None or ra.revoked_at is not None:
        raise NotFound("Role assignment not found")
    ra.revoked_at = utcnow()
    db.execute(update(RefreshToken).where(RefreshToken.user_id == ra.user_id, RefreshToken.revoked_at.is_(None))
               .values(revoked_at=utcnow()))
    audit.record(db, action="role.revoked", entity_type="user", entity_id=ra.user_id, principal=actor,
                 hospital_id=ra.hospital_id, before={"role": ra.role})
    return ra
