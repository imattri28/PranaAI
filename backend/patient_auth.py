"""Prana AI — patient email/password authentication with HMAC tokens + persistence.

Phase 2 addition: patients sign up / log in with email + password and receive an
HMAC-signed, expiring bearer token (same pattern as ER staff auth). Credentials are
persisted to the PRANA_DB sqlite file when set, otherwise kept in-memory for the
demo. Scope: emergency triage / bed locks are associated with the logged-in patient
so logging out / switching patients releases the previous lock.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import threading
from datetime import datetime, timezone
from typing import Optional

PATIENT_SECRET = os.getenv("PATIENT_SECRET") or secrets.token_hex(32)
PATIENT_TTL_SECONDS = int(os.getenv("PATIENT_TTL", str(30 * 24 * 3600)))  # 30 days
DB_PATH = os.getenv("PRANA_DB", "").strip()

_sqlite_lock = threading.Lock()
_sqlite_conn = None


def _init_sqlite() -> None:
    global _sqlite_conn
    if DB_PATH and _sqlite_conn is None:
        _sqlite_conn = sqlite3.connect(DB_PATH, check_same_thread=False)
        _sqlite_conn.execute("PRAGMA journal_mode=WAL")
        _sqlite_conn.execute("PRAGMA synchronous=NORMAL")
        _sqlite_conn.executescript("""
        CREATE TABLE IF NOT EXISTS patient_auth(
            email TEXT PRIMARY KEY, password_hash TEXT NOT NULL,
            patient_id TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS ix_patient_auth_email ON patient_auth(email);
        """)
        _sqlite_conn.commit()


def _load_from_sqlite() -> None:
    if not DB_PATH:
        return
    try:
        _init_sqlite()
        with _sqlite_lock:
            rows = _sqlite_conn.execute(
                "SELECT email, password_hash, patient_id, name, created_at "
                "FROM patient_auth").fetchall()
        for email, ph, pid, name, created in rows:
            CREDENTIALS[email] = {
                "password_hash": ph, "patient_id": pid, "name": name,
                "created_at": created,
            }
    except Exception:
        pass


# email -> {password_hash, patient_id, name, created_at}
CREDENTIALS: dict[str, dict] = {}
_load_from_sqlite()


def _b64u(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _b64u_dec(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _pw_hash(password: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), PATIENT_SECRET.encode(),
                               120_000).hex()


def _make_patient_token(email: str, patient_id: str) -> str:
    payload = _b64u(json.dumps({"sub": email, "patient_id": patient_id,
                                "exp": int(_ts()) + PATIENT_TTL_SECONDS}).encode())
    sig = _b64u(hmac.new(PATIENT_SECRET.encode(), payload.encode(),
                         hashlib.sha256).digest())
    return f"{payload}.{sig}"


def _ts() -> float:
    return datetime.now(timezone.utc).timestamp()


def _verify_patient_token(token: str) -> Optional[dict]:
    try:
        payload, sig = token.split(".")
        want = _b64u(hmac.new(PATIENT_SECRET.encode(), payload.encode(),
                              hashlib.sha256).digest())
        if not hmac.compare_digest(sig, want):
            return None
        data = json.loads(_b64u_dec(payload))
        if data.get("exp", 0) < int(_ts()):
            return None
        return data
    except Exception:
        return None


def _persist(email: str, password_hash: str, patient_id: str, name: str,
             created_at: str) -> None:
    if not DB_PATH:
        return
    try:
        _init_sqlite()
        with _sqlite_lock:
            _sqlite_conn.execute(
                "INSERT OR REPLACE INTO patient_auth VALUES(?,?,?,?,?)",
                (email, password_hash, patient_id, name, created_at))
            _sqlite_conn.commit()
    except Exception:
        pass


def signup(email: str, password: str, name: str) -> dict:
    email = (email or "").strip().lower()
    name = (name or "").strip()
    if not email or "@" not in email:
        raise ValueError("Invalid email")
    if len(password) < 6:
        raise ValueError("Password must be at least 6 characters")
    if email in CREDENTIALS:
        raise ValueError("Email already registered")
    patient_id = f"PAT-{secrets.token_hex(4).upper()}"
    now = _now_iso()
    CREDENTIALS[email] = {
        "password_hash": _pw_hash(password), "patient_id": patient_id,
        "name": name, "created_at": now,
    }
    _persist(email, CREDENTIALS[email]["password_hash"], patient_id, name, now)
    return {"patient_id": patient_id, "email": email, "name": name,
            "created_at": now}


def login(email: str, password: str) -> dict:
    email = (email or "").strip().lower()
    rec = CREDENTIALS.get(email)
    if rec is None or not hmac.compare_digest(rec["password_hash"], _pw_hash(password)):
        raise ValueError("Invalid email or password")
    token = _make_patient_token(email, rec["patient_id"])
    return {"token": token, "patient_id": rec["patient_id"], "email": email,
            "name": rec["name"], "expires_in": PATIENT_TTL_SECONDS}


def get_patient_by_email(email: str) -> Optional[dict]:
    return CREDENTIALS.get(email.lower())


def patient_from_token(token: str) -> Optional[dict]:
    data = _verify_patient_token(token)
    if data is None:
        return None
    return CREDENTIALS.get(data.get("sub"))


if __name__ == "__main__":
    import sys
    signup("demo@prana.ai", "Password123", "Demo Patient")
    print(login("demo@prana.ai", "Password123"))
