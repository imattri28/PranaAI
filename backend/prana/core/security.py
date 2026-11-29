"""Security primitives: password hashing, JWTs, opaque tokens, field encryption, TOTP, API keys."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from cryptography.fernet import Fernet, InvalidToken

from .config import get_settings

# Argon2id with library defaults (OWASP-aligned). The test environment uses cheap parameters for speed only.
_hasher = (PasswordHasher(time_cost=1, memory_cost=1024, parallelism=1) if get_settings().env == "test"
           else PasswordHasher())
# A valid hash of a random password, used to equalise timing when the user does not exist.
_DUMMY_HASH = _hasher.hash(secrets.token_urlsafe(16))


def utcnow() -> datetime:
    return datetime.now(UTC)


# ---------------------------------------------------------------- passwords
def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    try:
        return _hasher.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def password_needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


def validate_password_strength(password: str) -> str | None:
    if len(password) < 10:
        return "Password must be at least 10 characters"
    if len(password) > 128:
        return "Password must be at most 128 characters"
    classes = sum([any(c.islower() for c in password), any(c.isupper() for c in password),
                   any(c.isdigit() for c in password), any(not c.isalnum() for c in password)])
    if classes < 3:
        return "Password must mix at least three of: lowercase, uppercase, digits, symbols"
    return None


# ---------------------------------------------------------------- JWT
def create_jwt(subject: str, token_type: str, ttl_seconds: int, claims: dict[str, Any] | None = None) -> str:
    s = get_settings()
    now = utcnow()
    payload: dict[str, Any] = {
        "sub": subject, "typ": token_type, "iss": s.jwt_issuer, "aud": s.jwt_audience,
        "iat": int(now.timestamp()), "nbf": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=ttl_seconds)).timestamp()), "jti": uuid.uuid4().hex,
    }
    if claims:
        payload.update(claims)
    return jwt.encode(payload, s.jwt_secret, algorithm="HS256")


def decode_jwt(token: str, expected_type: str) -> dict[str, Any] | None:
    s = get_settings()
    try:
        payload = jwt.decode(token, s.jwt_secret, algorithms=["HS256"], audience=s.jwt_audience,
                             issuer=s.jwt_issuer, options={"require": ["exp", "sub", "typ"]})
    except jwt.PyJWTError:
        return None
    if payload.get("typ") != expected_type:
        return None
    return payload


# ---------------------------------------------------------------- opaque tokens
def new_opaque_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def hmac_hex(value: str, purpose: str) -> str:
    """Keyed hash for short secrets (OTP codes) so a DB leak does not allow offline brute force."""
    key = hashlib.sha256((purpose + ":" + get_settings().jwt_secret).encode()).digest()
    return hmac.new(key, value.encode(), hashlib.sha256).hexdigest()


def constant_time_equals(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())


# ---------------------------------------------------------------- field encryption
def _fernet() -> Fernet:
    return Fernet(get_settings().fernet_key)


def encrypt_field(plaintext: str) -> str:
    return _fernet().encrypt(plaintext.encode()).decode()


def decrypt_field(ciphertext: str) -> str | None:
    try:
        return _fernet().decrypt(ciphertext.encode()).decode()
    except InvalidToken:
        return None


# ---------------------------------------------------------------- TOTP (RFC 6238)
def new_totp_secret() -> str:
    return pyotp.random_base32()


def totp_uri(secret: str, account: str) -> str:
    return pyotp.TOTP(secret).provisioning_uri(name=account, issuer_name="Prana AI")


def verify_totp(secret: str, code: str, last_step: int | None = None) -> int | None:
    """Return the matched time-step, or None. Codes at or before ``last_step`` are rejected (no replay)."""
    code = (code or "").strip().replace(" ", "")
    if not code.isdigit() or len(code) != 6:
        return None
    totp = pyotp.TOTP(secret)
    now_step = int(utcnow().timestamp()) // totp.interval
    for step in (now_step - 1, now_step, now_step + 1):
        if last_step is not None and step <= last_step:
            continue
        if hmac.compare_digest(totp.generate_otp(step), code):
            return step
    return None


# ---------------------------------------------------------------- integration API keys
API_KEY_PREFIX = "prk"


def new_api_key() -> tuple[str, str, str]:
    """Return (full_key, lookup_prefix, sha256_hash). Only the hash and prefix are stored."""
    lookup = secrets.token_hex(6)
    secret = secrets.token_urlsafe(32)
    full = f"{API_KEY_PREFIX}_{lookup}_{secret}"
    return full, lookup, sha256_hex(full)


def parse_api_key(full: str) -> str | None:
    parts = (full or "").split("_", 2)
    if len(parts) != 3 or parts[0] != API_KEY_PREFIX or len(parts[1]) != 12:
        return None
    return parts[1]
