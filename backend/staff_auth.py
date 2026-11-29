"""Staff (ER/clinic) authentication, separated from main.py.

Demo accounts and password hashes live in hospital_data.STAFF_ACCOUNTS and are
unchanged. This module owns only the credential check and session issuance, so both
staff and patient logins route through the shared auth_sessions registry.

Password hashing: existing static-salt hashes are verified as-is; on next successful
login they are transparently re-hashed with a per-user salt (salt:hash storage).
"""
from __future__ import annotations

import hmac

import hospital_data as hd
import auth_security as sec
import auth_sessions as ses


def verify_credentials(username: str, password: str) -> dict | None:
    """Verify staff credentials. Legacy static-salt hash upgraded on success."""
    acct = hd.STAFF_ACCOUNTS.get(username)
    if not acct:
        return None
    stored = acct["password_hash"]
    if ":" in stored:
        # New per-user salt format
        if not sec.verify_stored(password, stored):
            return None
    else:
        # Legacy static-salt format (hd.pw_hash)
        if not hmac.compare_digest(hd.pw_hash(password), stored):
            return None
        # Transparently upgrade to per-user salt
        salt, new_hash = sec.hash_password(password)
        acct["password_hash"] = sec.encode_hash(salt, new_hash)
    return {"username": username, "display_name": acct["display_name"]}


def login(username: str, password: str, device_hint: str = "") -> dict:
    """Verify credentials and issue a revocable staff session."""
    info = verify_credentials(username, password)
    if info is None:
        raise ValueError("Invalid username or password")
    return ses.create_session(sub=info["username"], role="staff",
                              display_name=info["display_name"], device_hint=device_hint,
                              ttl=sec.AUTH_TTL_SECONDS)
