"""Patient sign-in without SMS: a one-time code by email, or Google (OAuth 2.0 / OpenID Connect).

Both end in the same place as phone OTP: a PATIENT account and a normal Prana AI session (access token + rotating
refresh cookie). Staff and authority accounts can never sign in this way; they keep password + TOTP.

Google flow (authorization code + PKCE, server side):
  /auth/oauth/google/start  -> state, nonce and PKCE verifier in a signed, 10-minute, HttpOnly cookie -> Google
  /auth/oauth/google/callback -> state checked, code exchanged (client secret + verifier), ID token verified
     (Google's keys, audience, issuer, expiry, nonce, email_verified) -> account found by Google "sub", else by
     verified email, else created -> session cookies set -> redirect into the app.
"""

from __future__ import annotations

import base64
import hashlib
import logging
import re
import secrets
from datetime import timedelta
from typing import Any
from urllib.parse import urlencode

import httpx
import jwt
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..audit import service as audit
from ..core.config import get_settings
from ..core.errors import AppError, NotAuthenticated, PermissionDenied, ValidationFailed
from ..core.rbac import Role
from ..core.security import create_jwt, decode_jwt, hmac_hex, utcnow
from ..notifications.providers import DeliveryError, email_provider
from .models import OtpChallenge, RoleAssignment, User, UserIdentity
from .service import TERMS_POLICY_VERSION, IssuedTokens, _has_organisation_role, _issue, normalise_email

log = logging.getLogger("prana.identity")
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$")

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"  # noqa: S105 - endpoint, not a secret
GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ISSUERS = ("https://accounts.google.com", "accounts.google.com")
OAUTH_STATE_TTL = 600


def valid_email(raw: str) -> str:
    email = normalise_email(raw)
    if len(email) > 254 or not EMAIL_RE.match(email):
        raise ValidationFailed("Enter a valid email address", code="EMAIL_INVALID")
    return email


def providers() -> dict[str, bool]:
    s = get_settings()
    return {"phone": True, "email": True,
            "google": bool(s.google_oauth_client_id and s.google_oauth_client_secret)}


# ------------------------------------------------------------------ shared: find or create the patient
def _create_patient(db: Session, *, email: str, name: str) -> User:
    from ..patients.models import ConsentRecord, PatientProfile

    now = utcnow()
    user = User(email=email, full_name=name, email_verified_at=now, status="ACTIVE")
    db.add(user)
    db.flush()
    db.add(RoleAssignment(user_id=user.id, role=Role.PATIENT.value))
    db.add(PatientProfile(user_id=user.id, full_name=name))
    db.add(ConsentRecord(user_id=user.id, purpose="TERMS_OF_SERVICE", policy_version=TERMS_POLICY_VERSION))
    audit.record(db, action="patient.registered", entity_type="user", entity_id=user.id, actor_type="SYSTEM",
                 after={"via": "email"})
    db.flush()
    db.refresh(user)
    return user


def _finish(db: Session, user: User, *, via: str, user_agent: str | None) -> IssuedTokens:
    if user.status != "ACTIVE":
        db.commit()
        raise NotAuthenticated("This account is disabled", code="ACCOUNT_DISABLED")
    if _has_organisation_role(user):
        db.commit()
        raise PermissionDenied("Use Hospital & authority sign-in for this account", code="STAFF_LOGIN_REQUIRED")
    if not any(a.role == Role.PATIENT.value for a in user.role_assignments):
        db.add(RoleAssignment(user_id=user.id, role=Role.PATIENT.value))
        db.flush()
        db.refresh(user)
    now = utcnow()
    user.email_verified_at = user.email_verified_at or now
    user.last_login_at = now
    tokens = _issue(db, user, mfa_verified=False, user_agent=user_agent)
    audit.record(db, action="patient.login", entity_type="user", entity_id=user.id, actor_type="SYSTEM",
                 meta={"via": via})
    db.commit()
    return tokens


# ------------------------------------------------------------------ email one-time code
def request_email_code(db: Session, email_raw: str) -> dict[str, Any]:
    s = get_settings()
    email = valid_email(email_raw)
    now = utcnow()
    latest = db.execute(select(OtpChallenge).where(OtpChallenge.email == email)
                        .order_by(OtpChallenge.created_at.desc()).limit(1)).scalar_one_or_none()
    if latest and (now - latest.created_at).total_seconds() < s.otp_resend_cooldown_seconds:
        wait = int(s.otp_resend_cooldown_seconds - (now - latest.created_at).total_seconds()) + 1
        raise AppError("Please wait before requesting another code", code="OTP_COOLDOWN", status_code=429,
                       details={"retry_after": wait}, headers={"Retry-After": str(wait)})
    db.execute(update(OtpChallenge).where(OtpChallenge.email == email, OtpChallenge.consumed_at.is_(None))
               .values(consumed_at=now))
    code = f"{secrets.randbelow(10 ** 6):06d}"
    db.add(OtpChallenge(email=email, purpose="LOGIN", code_hash=hmac_hex(code, "otp-email"),
                        max_attempts=s.otp_max_attempts, created_at=now,
                        expires_at=now + timedelta(seconds=s.otp_ttl_seconds)))
    minutes = s.otp_ttl_seconds // 60
    try:
        channel = email_provider().send(
            email, f"{code} is your Prana AI sign-in code",
            f"Your Prana AI sign-in code is {code}.\n\nIt expires in {minutes} minutes. Do not share it with anyone.\n"
            "If you did not try to sign in, you can ignore this email.\n\n"
            "In a medical emergency, call 112 or 108 — do not wait for this email.")
    except DeliveryError as exc:
        db.rollback()
        log.error("email_code_delivery_failed", extra={"error": str(exc)})
        raise AppError("We could not send the email. Check the address and try again.", code="OTP_DELIVERY_FAILED",
                       status_code=503) from exc
    db.commit()
    delivered = channel != "console"
    out: dict[str, Any] = {"sent": delivered, "delivery": "email" if delivered else "development_log",
                           "expires_in": s.otp_ttl_seconds, "resend_after": s.otp_resend_cooldown_seconds}
    if not delivered and s.otp_dev_echo and s.env == "development":
        out["dev_code"] = code  # DEVELOPMENT ONLY (see Settings.otp_dev_echo)
    return out


def verify_email_code(db: Session, email_raw: str, code: str, *, full_name: str | None, accept_terms: bool,
                      user_agent: str | None) -> tuple[IssuedTokens, bool]:
    email = valid_email(email_raw)
    now = utcnow()
    ch = db.execute(select(OtpChallenge).where(OtpChallenge.email == email, OtpChallenge.consumed_at.is_(None))
                    .order_by(OtpChallenge.created_at.desc()).limit(1).with_for_update()).scalar_one_or_none()
    if ch is None or ch.expires_at <= now:
        raise ValidationFailed("The code has expired. Request a new one.", code="OTP_EXPIRED")
    if ch.attempts >= ch.max_attempts:
        ch.consumed_at = now
        db.commit()
        raise ValidationFailed("Too many incorrect attempts. Request a new code.", code="OTP_ATTEMPTS_EXCEEDED")
    if not secrets.compare_digest(ch.code_hash, hmac_hex((code or "").strip(), "otp-email")):
        ch.attempts += 1
        db.commit()
        raise ValidationFailed("Incorrect code", code="OTP_INVALID",
                               details={"attempts_left": max(ch.max_attempts - ch.attempts, 0)})
    ch.consumed_at = now
    user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    created = False
    if user is None:
        if not accept_terms:
            db.commit()
            raise ValidationFailed("Please accept the terms and privacy policy to create an account",
                                   code="TERMS_REQUIRED")
        name = (full_name or "").strip()
        if not (2 <= len(name) <= 160):
            db.commit()
            raise ValidationFailed("Please enter your name", code="NAME_REQUIRED")
        user = _create_patient(db, email=email, name=name)
        created = True
    return _finish(db, user, via="email", user_agent=user_agent), created


# ------------------------------------------------------------------ Google (OpenID Connect)
def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def safe_return_to(value: str | None) -> str:
    v = (value or "").strip()
    return v if v.startswith("/") and not v.startswith("//") and "\\" not in v and len(v) <= 500 else "/care"


def redirect_uri() -> str:
    return get_settings().public_app_url.rstrip("/") + "/api/v1/auth/oauth/google/callback"


def google_start(return_to: str | None) -> tuple[str, str]:
    """Returns (authorization URL, signed state cookie value)."""
    s = get_settings()
    if not providers()["google"]:
        raise AppError("Google sign-in is not configured", code="OAUTH_NOT_CONFIGURED", status_code=503)
    state, nonce, verifier = secrets.token_urlsafe(24), secrets.token_urlsafe(24), secrets.token_urlsafe(48)
    cookie = create_jwt("oauth", "oauth_state", OAUTH_STATE_TTL,
                        {"state": state, "nonce": nonce, "pkce": verifier, "rt": safe_return_to(return_to)})
    params = {"client_id": s.google_oauth_client_id, "redirect_uri": redirect_uri(), "response_type": "code",
              "scope": "openid email profile", "state": state, "nonce": nonce, "prompt": "select_account",
              "code_challenge": _b64url(hashlib.sha256(verifier.encode()).digest()),
              "code_challenge_method": "S256"}
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}", cookie


def exchange_code(code: str, verifier: str) -> dict[str, Any]:
    s = get_settings()
    try:
        r = httpx.post(GOOGLE_TOKEN_URL, timeout=10, data={
            "code": code, "client_id": s.google_oauth_client_id, "client_secret": s.google_oauth_client_secret,
            "redirect_uri": redirect_uri(), "grant_type": "authorization_code", "code_verifier": verifier})
        data = r.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise NotAuthenticated("Could not reach Google", code="OAUTH_EXCHANGE_FAILED") from exc
    if r.status_code != 200 or "id_token" not in data:
        log.warning("oauth_exchange_failed", extra={"status": r.status_code, "error": str(data.get("error"))[:80]})
        raise NotAuthenticated("Google sign-in failed", code="OAUTH_EXCHANGE_FAILED")
    return data


_jwks: jwt.PyJWKClient | None = None


def verify_id_token(raw: str, nonce: str) -> dict[str, Any]:
    global _jwks
    s = get_settings()
    try:
        _jwks = _jwks or jwt.PyJWKClient(GOOGLE_JWKS_URL, cache_keys=True)
        key = _jwks.get_signing_key_from_jwt(raw).key
        claims = jwt.decode(raw, key, algorithms=["RS256"], audience=s.google_oauth_client_id,
                            options={"require": ["exp", "iat", "iss", "aud", "sub"]})
    except jwt.PyJWTError as exc:
        raise NotAuthenticated("Google sign-in could not be verified", code="OAUTH_TOKEN_INVALID") from exc
    if claims.get("iss") not in GOOGLE_ISSUERS or not secrets.compare_digest(str(claims.get("nonce", "")), nonce):
        raise NotAuthenticated("Google sign-in could not be verified", code="OAUTH_TOKEN_INVALID")
    return claims


def google_callback(db: Session, *, code: str | None, state: str | None, error: str | None, cookie: str | None,
                    user_agent: str | None) -> tuple[IssuedTokens, str]:
    """Returns (tokens, return_to). Raises AppError subclasses with an error code for the redirect."""
    st = decode_jwt(cookie or "", "oauth_state")
    if st is None:
        raise NotAuthenticated("The sign-in took too long. Please try again.", code="OAUTH_STATE_EXPIRED")
    if error:
        raise NotAuthenticated("Google sign-in was cancelled", code="OAUTH_CANCELLED")
    if not code or not state or not secrets.compare_digest(state, st["state"]):
        raise NotAuthenticated("Google sign-in could not be verified", code="OAUTH_STATE_MISMATCH")
    claims = verify_id_token(exchange_code(code, st["pkce"])["id_token"], st["nonce"])
    if claims.get("email_verified") is not True or not claims.get("email"):
        raise PermissionDenied("Your Google account email is not verified", code="OAUTH_EMAIL_UNVERIFIED")
    sub, email = str(claims["sub"]), valid_email(claims["email"])
    name = (claims.get("name") or email.split("@")[0]).strip()[:160] or "Patient"

    ident = db.execute(select(UserIdentity).where(UserIdentity.provider == "google", UserIdentity.subject == sub)
                       ).scalar_one_or_none()
    user = db.get(User, ident.user_id) if ident else None
    if user is None:
        user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
        if user is not None and _has_organisation_role(user):
            raise PermissionDenied("Use Hospital & authority sign-in for this account", code="STAFF_LOGIN_REQUIRED")
        if user is None:
            # Signing in with Google means accepting the terms shown on the sign-in page next to the button.
            user = _create_patient(db, email=email, name=name)
        db.add(UserIdentity(user_id=user.id, provider="google", subject=sub, email=email))
        db.flush()
    else:
        ident.last_used_at, ident.email = utcnow(), email
    return _finish(db, user, via="google", user_agent=user_agent), st["rt"]
