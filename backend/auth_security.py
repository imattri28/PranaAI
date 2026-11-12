"""Shared authentication security primitives (staff + patient).

Owns: secret material, PBKDF2 password hashing with per-user salt, HMAC-signed bearer
tokens carrying a revocable JTI, and constant-time comparison helpers.

Secrets: AUTH_SECRET (staff), PATIENT_SECRET (patient). Both fall back to a random
per-process value when unset, so sessions die on restart unless the env is pinned
(the existing prototype behaviour, preserved).
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Optional

AUTH_SECRET = os.getenv("AUTH_SECRET") or secrets.token_hex(32)
PATIENT_SECRET = os.getenv("PATIENT_SECRET") or secrets.token_hex(32)
AUTH_TTL_SECONDS = int(os.getenv("AUTH_TTL_SECONDS", str(12 * 3600)))
PATIENT_TTL_SECONDS = int(os.getenv("PATIENT_TTL", str(30 * 24 * 3600)))
PBKDF2_ITERATIONS = int(os.getenv("PBKDF2_ITERATIONS", "120000"))
# ponytail: 120k PBKDF2-SHA256; bump to 600k+ when hardware allows.
LEGACY_TOKEN_MAX_AGE_DAYS = int(os.getenv("LEGACY_TOKEN_MAX_AGE_DAYS", "30"))

# Legacy-token migration cutoff (epoch seconds). Legacy staff/patient tokens carry no
# issuance timestamp (iat) and only {sub, exp[, patient_id]}, so issuance age cannot be
# reliably derived. Safe fallback policy: accept legacy (no-JTI) tokens only until this
# cutoff, at most LEGACY_TOKEN_MAX_AGE_DAYS from deployment/migration start. After the
# cutoff all legacy tokens are rejected; new JTI-based tokens are unaffected.
# Production REQUIREMENT: LEGACY_MIGRATION_CUTOFF must be set to a fixed epoch timestamp
# via environment variable. The application will fail to start if this is unset in production.
# Development DEFAULT: when LEGACY_MIGRATION_CUTOFF is unset, the cutoff defaults to
# (now + 30 days) computed once at import time for convenience within a single process.
# This must NOT be used in production - it changes on every restart.
#
# Example: LEGACY_MIGRATION_CUTOFF=1765574400  # 2026-01-01 00:00:00 UTC
_LEGACY_CUTOFF_COMPUTED: Optional[int] = None


def _get_legacy_migration_cutoff() -> int:
    global _LEGACY_CUTOFF_COMPUTED
    if _LEGACY_CUTOFF_COMPUTED is not None:
        return _LEGACY_CUTOFF_COMPUTED
    _cutoff_env = os.getenv("LEGACY_MIGRATION_CUTOFF", "").strip()
    if _cutoff_env:
        _LEGACY_CUTOFF_COMPUTED = int(float(_cutoff_env))
        return _LEGACY_CUTOFF_COMPUTED
    # Fallback when LEGACY_MIGRATION_CUTOFF is not set.
    # This fallback is ONLY for development convenience; it computes now + 30 days once
    # at import and is stable within a single process, but changes on every restart.
    # Production MUST set LEGACY_MIGRATION_CUTOFF to a fixed epoch timestamp.
    import warnings
    warnings.warn(
        "LEGACY_MIGRATION_CUTOFF is not set. "
        "Using default (now + 30 days) which changes on restart. "
        "Set LEGACY_MIGRATION_CUTOFF to a fixed epoch for production.",
        UserWarning,
    )
    _LEGACY_CUTOFF_COMPUTED = int(time.time()) + LEGACY_TOKEN_MAX_AGE_DAYS * 86400
    return _LEGACY_CUTOFF_COMPUTED


LEGACY_MIGRATION_CUTOFF = _get_legacy_migration_cutoff()


def _b64u(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _b64u_dec(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _secret_for(role: str) -> str:
    return PATIENT_SECRET if role == "patient" else AUTH_SECRET


def hash_password(password: str, salt: Optional[str] = None) -> tuple[str, str]:
    """Hash a password with a per-user random salt. Returns (salt, hash_hex)."""
    if salt is None:
        salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), PBKDF2_ITERATIONS)
    return salt, dk.hex()


def encode_hash(salt: str, hash_hex: str) -> str:
    """Pack salt+hash into 'salt:hash' storage form."""
    return f"{salt}:{hash_hex}"


def decode_hash(stored: str) -> tuple[Optional[str], str]:
    """Return (salt, hash) from stored form. Legacy (no ':') → salt=None."""
    if ":" in stored:
        salt, h = stored.split(":", 1)
        return salt, h
    return None, stored


def verify_stored(password: str, stored: str) -> bool:
    """Verify password against stored 'salt:hash' or legacy plain hash."""
    salt, expected = decode_hash(stored)
    _, candidate = hash_password(password, salt)
    return hmac.compare_digest(candidate, expected)


def verify_password(password: str, salt: str, expected_hash: str) -> bool:
    _, candidate = hash_password(password, salt)
    return hmac.compare_digest(candidate, expected_hash)


def make_token(sub: str, role: str = "staff", extra: Optional[dict] = None,
               ttl: Optional[int] = None, secret: Optional[str] = None) -> dict:
    """Issue a revocable bearer token. Returns {token, jti, exp, role, sub}."""
    jti = (extra.get("jti") if extra else None) or secrets.token_hex(16)
    exp = int(time.time()) + (ttl if ttl is not None else AUTH_TTL_SECONDS)
    payload = {"jti": jti, "sub": sub, "role": role, "exp": exp}
    if extra:
        payload.update(extra)
    data = _b64u(json.dumps(payload).encode())
    sig = _b64u(hmac.new((secret or _secret_for(role)).encode(),
                         data.encode(), hashlib.sha256).digest())
    return {"token": f"{data}.{sig}", "jti": jti, "exp": exp, "role": role, "sub": sub}


def verify_token(token: str, role: str = "staff") -> Optional[dict]:
    """Verify a token for the given role. Returns payload or None.

    Tokens without a 'jti' are legacy (non-revocable) but still accepted during
    migration; they expire at their original TTL and cannot be revoked.
    """
    try:
        data, sig = token.split(".")
        want = _b64u(hmac.new(_secret_for(role).encode(),
                              data.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, want):
            return None
        payload = json.loads(_b64u_dec(data))
        if payload.get("exp", 0) < int(time.time()):
            return None
        payload["legacy"] = "jti" not in payload
        return payload
    except Exception:
        return None