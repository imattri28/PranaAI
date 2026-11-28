"""Shared server-side session registry for staff and patient roles.

A session is the revocable source of truth; tokens carry a JTI that maps here.
Legacy tokens (issued before this registry) have no JTI: they verify by signature
and expiry but cannot be revoked, and expire at their original TTL.

In-memory fallback keeps the demo working without PRANA_DB; when PRANA_DB is set,
sessions are persisted in auth_sessions (WAL, concurrent-safe).
"""
from __future__ import annotations

import os
import sqlite3
import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Optional

import auth_security as sec

DB_PATH = os.getenv("PRANA_DB", "").strip()
_db_lock = threading.Lock()
_db_conn: Optional[sqlite3.Connection] = None
_MEM: dict[str, dict] = {}   # jti -> record (DB-less fallback)


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _conn() -> Optional[sqlite3.Connection]:
    global _db_conn
    if not DB_PATH:
        return None
    if _db_conn is None:
        _db_conn = sqlite3.connect(DB_PATH, check_same_thread=False)
        _db_conn.execute("PRAGMA journal_mode=WAL")
        _db_conn.execute("PRAGMA synchronous=NORMAL")
    return _db_conn


def init_db() -> None:
    """Idempotent schema creation. Safe to call at import and at startup."""
    c = _conn()
    if c is None:
        return
    with _db_lock:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS auth_sessions (
            jti TEXT PRIMARY KEY,
            role TEXT NOT NULL,
            sub TEXT NOT NULL,
            patient_id TEXT,
            display_name TEXT,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            revoked INTEGER NOT NULL DEFAULT 0,
            revoked_at TEXT,
            device_hint TEXT
        );
        CREATE INDEX IF NOT EXISTS ix_auth_sessions_sub
            ON auth_sessions(sub, role, revoked, expires_at);
        CREATE TABLE IF NOT EXISTS rate_limit (
            key TEXT NOT NULL,
            window_start TEXT NOT NULL,
            count INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (key, window_start)
        );
        CREATE INDEX IF NOT EXISTS ix_rate_limit_key ON rate_limit(key, window_start);
        CREATE TABLE IF NOT EXISTS otp_challenges (
            id TEXT PRIMARY KEY,
            sub TEXT NOT NULL,
            channel TEXT NOT NULL,
            code_hmac TEXT NOT NULL,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 0,
            max_attempts INTEGER NOT NULL DEFAULT 5,
            used INTEGER NOT NULL DEFAULT 0,
            resend_count INTEGER NOT NULL DEFAULT 0,
            last_resend_at TEXT
        );
        CREATE INDEX IF NOT EXISTS ix_otp_sub ON otp_challenges(sub, channel, used, expires_at);
        """)
        c.commit()


def _put(record: dict) -> None:
    _MEM[record["jti"]] = record
    c = _conn()
    if c is not None:
        with _db_lock:
            c.execute(
                "INSERT OR REPLACE INTO auth_sessions"
                "(jti,role,sub,patient_id,display_name,created_at,expires_at,revoked,revoked_at,device_hint)"
                " VALUES(?,?,?,?,?,?,?,?,?,?)",
                (record["jti"], record["role"], record["sub"], record.get("patient_id", ""),
                 record.get("display_name", ""), record["created_at"], record["expires_at"],
                 int(bool(record.get("revoked"))), record.get("revoked_at"), record.get("device_hint", "")))
            c.commit()


def _get(jti: str) -> Optional[dict]:
    if jti in _MEM:
        return _MEM[jti]
    c = _conn()
    if c is None:
        return None
    with _db_lock:
        row = c.execute(
            "SELECT jti,role,sub,patient_id,display_name,created_at,expires_at,revoked,device_hint"
            " FROM auth_sessions WHERE jti=?", (jti,)).fetchone()
    if row is None:
        return None
    return {"jti": row[0], "role": row[1], "sub": row[2], "patient_id": row[3],
            "display_name": row[4], "created_at": row[5], "expires_at": row[6],
            "revoked": bool(row[7]), "device_hint": row[8]}


def create_session(sub: str, role: str, display_name: str = "", patient_id: str = "",
                   ttl: Optional[int] = None, device_hint: str = "") -> dict:
    """Create a persisted session and issue a revocable token for it."""
    if ttl is None:
        ttl = sec.PATIENT_TTL_SECONDS if role == "patient" else sec.AUTH_TTL_SECONDS
    jti = uuid.uuid4().hex
    exp = int(time.time()) + ttl
    record = {"jti": jti, "role": role, "sub": sub, "patient_id": patient_id or "",
              "display_name": display_name,
              "created_at": _now_iso(),
              "expires_at": datetime.fromtimestamp(exp, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
              "revoked": False, "revoked_at": None, "device_hint": device_hint}
    _put(record)
    token_info = sec.make_token(sub=sub, role=role,
                                extra={"jti": jti, "patient_id": record["patient_id"] or None},
                                ttl=ttl)
    return {"session": record, "token": token_info["token"], "jti": jti, "exp": exp,
            "role": role, "sub": sub, "expires_in": ttl}


def verify_session(token: str, role: str) -> Optional[dict]:
    """Verify a token for the given role, enforcing server-side revocation.

    Legacy tokens (no JTI) are accepted but flagged legacy=True (non-revocable).
    Expiry is enforced for all tokens. Legacy tokens lack iat so issuance age cannot
    be derived; they are accepted only until LEGACY_MIGRATION_CUTOFF (configurable,
    max 30-day grace period). After the cutoff, all legacy tokens are rejected.
    New JTI-based tokens are unaffected by the cutoff.
    """
    payload = sec.verify_token(token, role)
    if payload is None:
        return None
    now = int(time.time())
    # Enforce expiry for ALL tokens (legacy + new JTI-based).
    if payload.get("exp", 0) < now:
        return None
    jti = payload.get("jti")
    if not jti:
        # Migration cutoff: legacy tokens have no trustworthy iat, so we cannot
        # enforce a per-token 30-day age; accept only during the grace period.
        if now > int(sec.LEGACY_MIGRATION_CUTOFF):
            return None
        payload["legacy"] = True
        return payload
    rec = _get(jti)
    if rec is None:
        # Signed but no session record (DB wiped / DB-less mode without _put).
        # Treat as legacy, but only within the migration window — never indefinitely.
        if now > int(sec.LEGACY_MIGRATION_CUTOFF):
            return None
        payload["legacy"] = True
        return payload
    if rec["revoked"]:
        return None
    if payload.get("exp", 0) < int(time.time()):
        return None
    payload.update({"sub": rec["sub"], "role": rec["role"],
                    "patient_id": rec.get("patient_id", ""), "display_name": rec.get("display_name", ""),
                    "created_at": rec.get("created_at", ""), "legacy": False})
    return payload


def revoke_session(jti: str) -> bool:
    """Revoke a single session by JTI. Returns True if a session was revoked."""
    if jti in _MEM:
        _MEM[jti]["revoked"] = True
        _MEM[jti]["revoked_at"] = _now_iso()
    c = _conn()
    if c is None:
        return jti in _MEM
    with _db_lock:
        cur = c.execute("UPDATE auth_sessions SET revoked=1, revoked_at=? WHERE jti=?",
                        (_now_iso(), jti))
        c.commit()
        return cur.rowcount > 0


def revoke_all(sub: str, role: str, except_jti: Optional[str] = None) -> int:
    """Revoke every session for an identity. If except_jti is set, that session is kept."""
    for jti, rec in list(_MEM.items()):
        if rec.get("sub") == sub and rec.get("role") == role and not rec.get("revoked"):
            if except_jti and jti == except_jti:
                continue
            rec["revoked"] = True
            rec["revoked_at"] = _now_iso()
    c = _conn()
    if c is None:
        return sum(1 for r in _MEM.values() if r.get("revoked"))
    with _db_lock:
        if except_jti:
            cur = c.execute(
                "UPDATE auth_sessions SET revoked=1, revoked_at=?"
                " WHERE sub=? AND role=? AND jti!=? AND revoked=0",
                (_now_iso(), sub, role, except_jti))
        else:
            cur = c.execute(
                "UPDATE auth_sessions SET revoked=1, revoked_at=?"
                " WHERE sub=? AND role=? AND revoked=0",
                (_now_iso(), sub, role))
        c.commit()
        return cur.rowcount


def list_sessions(sub: str, role: str) -> list[dict]:
    """List active (non-revoked, unexpired) sessions for an identity."""
    out = []
    now = int(time.time())
    for jti, rec in _MEM.items():
        if rec.get("sub") == sub and rec.get("role") == role and not rec.get("revoked"):
            try:
                exp = int(datetime.fromisoformat(rec["expires_at"].replace("Z", "+00:00")).timestamp())
            except Exception:
                exp = 0
            if exp > now:
                out.append({"jti": jti, "sub": rec["sub"], "patient_id": rec.get("patient_id", ""),
                            "display_name": rec.get("display_name", ""), "created_at": rec.get("created_at", ""),
                            "expires_at": rec.get("expires_at", ""), "device_hint": rec.get("device_hint", "")})
    c = _conn()
    if c is not None:
        with _db_lock:
            rows = c.execute(
                "SELECT jti,sub,patient_id,display_name,created_at,expires_at,device_hint"
                " FROM auth_sessions WHERE sub=? AND role=? AND revoked=0", (sub, role)).fetchall()
        for r in rows:
            if not any(o["jti"] == r[0] for o in out):
                out.append({"jti": r[0], "sub": r[1], "patient_id": r[2], "display_name": r[3],
                            "created_at": r[4], "expires_at": r[5], "device_hint": r[6]})
    out.sort(key=lambda x: x.get("created_at", ""), reverse=True)
    return out