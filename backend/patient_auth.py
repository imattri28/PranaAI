import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import auth_sessions as ses
import auth_notifications as notifier

from datetime import datetime, timezone
from typing import Optional

from auth_security import PATIENT_SECRET, PATIENT_TTL_SECONDS, hash_password, encode_hash, verify_stored
DB_PATH = os.getenv("PRANA_DB", "").strip()

_sqlite_lock = threading.Lock()
_sqlite_conn = None

# In-memory code store for demo/tests when PRANA_DB is unset.
_CODE_STORE: dict[str, dict] = {}


def _init_sqlite() -> None:
    global _sqlite_conn
    if DB_PATH and _sqlite_conn is None:
        _sqlite_conn = sqlite3.connect(DB_PATH, check_same_thread=False)
        _sqlite_conn.execute("PRAGMA journal_mode=WAL")
        _sqlite_conn.execute("PRAGMA synchronous=NORMAL")
        _sqlite_conn.executescript("""
        CREATE TABLE IF NOT EXISTS patient_auth(
            email TEXT PRIMARY KEY, password_hash TEXT NOT NULL,
            patient_id TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL,
            phone TEXT UNIQUE, age INTEGER, gender TEXT,
            email_verified INTEGER,
            email_verify_code_hash TEXT,
            email_verify_expires TEXT,
            email_verify_sent_at TEXT,
            reset_code_hash TEXT,
            reset_expires TEXT,
            reset_sent_at TEXT,
            phone_verified INTEGER,
            phone_otp_id TEXT);
        CREATE INDEX IF NOT EXISTS ix_patient_auth_email ON patient_auth(email);
        CREATE INDEX IF NOT EXISTS ix_patient_auth_phone ON patient_auth(phone);
        """)
        # ponytail: cheap idempotent migrations for existing DBs.
        for col, ddl in [("phone", "TEXT"), ("age", "INTEGER"), ("gender", "TEXT"),
                         ("email_verified", "INTEGER"), ("email_verify_code_hash", "TEXT"),
                         ("email_verify_expires", "TEXT"), ("email_verify_sent_at", "TEXT"),
                         ("reset_code_hash", "TEXT"), ("reset_expires", "TEXT"),
                         ("reset_sent_at", "TEXT"), ("phone_verified", "INTEGER"),
                         ("phone_otp_id", "TEXT")]:
            try:
                _sqlite_conn.execute(f"ALTER TABLE patient_auth ADD COLUMN {col} {ddl}")
            except Exception:
                pass
        # Existing users stay verified-by-default (NULL -> 1). New registrations opt into
        # the verification requirement explicitly (they set email_verified=0 themselves).
        _sqlite_conn.execute("UPDATE patient_auth SET email_verified=1 WHERE email_verified IS NULL")
        _sqlite_conn.execute("UPDATE patient_auth SET phone_verified=1 WHERE phone_verified IS NULL")
        _sqlite_conn.commit()
        ses.init_db()


def _load_from_sqlite() -> None:
    if not DB_PATH:
        return
    try:
        _init_sqlite()
        with _sqlite_lock:
            rows = _sqlite_conn.execute(
            "SELECT email,password_hash,patient_id,name,created_at,phone,age,gender,"
            "email_verified,phone_verified FROM patient_auth").fetchall()
        for email, ph, pid, name, created, phone, age, gender, ev, pv in rows:
            CREDENTIALS[email] = {
                "password_hash": ph, "patient_id": pid, "name": name,
                "created_at": created, "phone": phone, "age": age, "gender": gender,
                "email_verified": ev, "phone_verified": pv,
            }
    except Exception:
        pass


# email -> {password_hash, patient_id, name, created_at, phone, age, gender}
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


def _persist(rec: dict) -> None:
    if not DB_PATH:
        return
    try:
        _init_sqlite()
        with _sqlite_lock:
            _sqlite_conn.execute(
                "INSERT OR REPLACE INTO patient_auth(email,password_hash,patient_id,name,created_at,phone,age,gender,email_verified,phone_verified) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (rec["email"], rec["password_hash"], rec["patient_id"], rec["name"],
                 rec["created_at"], rec.get("phone"), rec.get("age"), rec.get("gender"),
                 rec.get("email_verified"), rec.get("phone_verified")))
            _sqlite_conn.commit()
    except Exception:
        pass


def _norm_phone(phone: str) -> str:
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    if len(digits) != 10:
        raise ValueError("Enter a valid 10-digit Indian mobile number")
    return "+91" + digits


def _norm_gender(g: str) -> str:
    g = (g or "").strip().lower()
    if g not in {"male", "female", "other"}:
        raise ValueError("Select a valid gender")
    return g


def _norm_age(age) -> int:
    try:
        a = int(age)
    except Exception:
        raise ValueError("Enter a valid age")
    if a < 0 or a > 120:
        raise ValueError("Enter a valid age")
    return a


def _public(rec: dict) -> dict:
    return {"patient_id": rec["patient_id"], "email": rec["email"], "name": rec.get("name"),
            "phone": rec.get("phone"), "age": rec.get("age"), "gender": rec.get("gender"),
            "created_at": rec.get("created_at"),
            "email_verified": bool(rec.get("email_verified")),
            "phone_verified": bool(rec.get("phone_verified"))}


def signup(email: str, password: str, name: str, phone: str = "", age=None, gender: str = "") -> dict:
    email = (email or "").strip().lower()
    name = (name or "").strip()
    if not email or "@" not in email:
        raise ValueError("Invalid email")
    if not name:
        raise ValueError("Name is required")
    if len(password or "") < 6:
        raise ValueError("Password must be at least 6 characters")
    phone_n = _norm_phone(phone)
    age_n = _norm_age(age)
    gender_n = _norm_gender(gender)
    if email in CREDENTIALS:
        raise ValueError("Email already registered")
    if any(r.get("phone") == phone_n for r in CREDENTIALS.values()):
        raise ValueError("Phone number already registered")
    patient_id = f"PAT-{secrets.token_hex(4).upper()}"
    now = _now_iso()
    rec = {
        "password_hash": encode_hash(*hash_password(password)), "patient_id": patient_id,
        "name": name, "created_at": now, "email": email,
        "phone": phone_n, "age": age_n, "gender": gender_n,
        "email_verified": 0, "phone_verified": 0,
    }
    CREDENTIALS[email] = rec
    _persist(rec)
    sess = ses.create_session(sub=email, role="patient", display_name=name,
                              patient_id=patient_id, ttl=PATIENT_TTL_SECONDS)
    return {"token": sess["token"], **_public(rec), "expires_in": sess["expires_in"]}


def _find_by_identifier(identifier: str) -> Optional[dict]:
    ident = (identifier or "").strip()
    if "@" in ident:
        return CREDENTIALS.get(ident.lower())
    try:
        phone_n = _norm_phone(ident)
    except Exception:
        return None
    for rec in CREDENTIALS.values():
        if rec.get("phone") == phone_n:
            return rec
    return None


def login(identifier: str, password: str) -> dict:
    rec = _find_by_identifier(identifier)
    if rec is None:
        raise ValueError("Invalid email/phone or password")
    stored = rec["password_hash"]
    if ":" in stored:
        # New per-user salt format
        if not verify_stored(password, stored):
            raise ValueError("Invalid email/phone or password")
    else:
        # Legacy static-salt format (_pw_hash with PATIENT_SECRET)
        if not hmac.compare_digest(_pw_hash(password or ""), stored):
            raise ValueError("Invalid email/phone or password")
        # Transparently upgrade to per-user salt
        salt, new_hash = hash_password(password or "")
        rec["password_hash"] = encode_hash(salt, new_hash)
        _persist(rec)
    sess = ses.create_session(sub=rec["email"], role="patient",
                              display_name=rec.get("name", ""),
                              patient_id=rec["patient_id"], ttl=PATIENT_TTL_SECONDS)
    return {"token": sess["token"], **_public(rec), "expires_in": sess["expires_in"]}


def _code_hmac(code: str) -> str:
    return hmac.new(PATIENT_SECRET.encode(), code.encode(), hashlib.sha256).hexdigest()


def _iso_from_ts(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _store_code(email: str, kind: str, code: str, ttl_seconds: int) -> None:
    """Atomically store a hashed verification/reset code with expiry."""
    code_hash = _code_hmac(code)
    expires = _iso_from_ts(int(_ts()) + ttl_seconds)
    field_hash = f"{kind}_code_hash"
    field_expires = f"{kind}_expires"
    if DB_PATH:
        with _sqlite_lock:
            _init_sqlite()
            _sqlite_conn.execute("BEGIN IMMEDIATE")
            _sqlite_conn.execute(
                f"UPDATE patient_auth SET {field_hash}=?, {field_expires}=? WHERE email=?",
                (code_hash, expires, email))
            _sqlite_conn.commit()
    _CODE_STORE[email] = {kind: {"hash": code_hash, "expires": expires, "used": False}}


def _consume_code(email: str, kind: str, code: str) -> bool:
    """Verify + consume a code atomically. Single-use: marks used after success."""
    code_hash = _code_hmac(code)
    now_iso = _now_iso()
    if DB_PATH:
        with _sqlite_lock:
            _init_sqlite()
            _sqlite_conn.execute("BEGIN IMMEDIATE")
            row = _sqlite_conn.execute(
                f"SELECT {kind}_code_hash, {kind}_expires FROM patient_auth WHERE email=?",
                (email,)).fetchone()
            if row is None:
                _sqlite_conn.rollback()
                return False
            stored_hash, expires = row
            if not stored_hash or expires <= now_iso:
                _sqlite_conn.rollback()
                return False
            if not hmac.compare_digest(stored_hash, code_hash):
                _sqlite_conn.rollback()
                return False
            _sqlite_conn.execute(
                f"UPDATE patient_auth SET {kind}_code_hash=NULL, {kind}_expires=NULL WHERE email=?",
                (email,))
            _sqlite_conn.commit()
        return True
    entry = _CODE_STORE.get(email, {}).get(kind)
    if not entry or entry["used"] or entry["expires"] <= now_iso:
        return False
    if not hmac.compare_digest(entry["hash"], code_hash):
        return False
    entry["used"] = True
    return True


def send_email_verification(email: str) -> None:
    """Issue a short-lived, single-use email verification code and send it."""
    email = (email or "").strip().lower()
    rec = CREDENTIALS.get(email)
    if rec is None:
        raise ValueError("Invalid email/phone or password")
    code = secrets.token_urlsafe(32)
    _store_code(email, "email_verify", code, ttl_seconds=900)  # 15 min
    with _sqlite_lock:
        if DB_PATH:
            _init_sqlite()
            _sqlite_conn.execute("UPDATE patient_auth SET email_verify_sent_at=? WHERE email=?",
                                 (_now_iso(), email))
            _sqlite_conn.commit()
        if email in CREDENTIALS:
            CREDENTIALS[email]["email_verify_sent_at"] = _now_iso()
    notifier.send_verification_email(email, code)


def verify_email(email: str, code: str) -> None:
    """Consume a verification code and mark the email verified."""
    email = (email or "").strip().lower()
    if not _consume_code(email, "email_verify", code):
        raise ValueError("Invalid or expired verification code")
    with _sqlite_lock:
        if DB_PATH:
            _init_sqlite()
            _sqlite_conn.execute("UPDATE patient_auth SET email_verified=1 WHERE email=?",
                                 (email,))
            _sqlite_conn.commit()
        if email in CREDENTIALS:
            CREDENTIALS[email]["email_verified"] = 1


def request_password_reset(email: str) -> None:
    """Issue a password-reset code. Always succeeds (no account enumeration)."""
    email = (email or "").strip().lower()
    rec = CREDENTIALS.get(email)
    if rec is None:
        # Account does not exist — pretend success to avoid enumeration.
        notifier.send_reset_email(email, "000000")
        return
    code = secrets.token_urlsafe(32)
    _store_code(email, "reset", code, ttl_seconds=1800)  # 30 min
    with _sqlite_lock:
        if DB_PATH:
            _init_sqlite()
            _sqlite_conn.execute("UPDATE patient_auth SET reset_sent_at=? WHERE email=?",
                                 (_now_iso(), email))
            _sqlite_conn.commit()
        if email in CREDENTIALS:
            CREDENTIALS[email]["reset_sent_at"] = _now_iso()
    notifier.send_reset_email(email, code)


def consume_password_reset(code: str, new_password: str) -> str:
    """Consume a reset code atomically, rehash password, revoke all sessions.

    Returns the email of the reset account.
    """
    if len(new_password or "") < 6:
        raise ValueError("Password must be at least 6 characters")
    # Find the email owning this code (linear scan; code table is small).
    target_email = None
    if DB_PATH:
        with _sqlite_lock:
            _init_sqlite()
            _sqlite_conn.execute("BEGIN IMMEDIATE")
            now_iso = _now_iso()
            rows = _sqlite_conn.execute(
                "SELECT email, reset_code_hash, reset_expires FROM patient_auth "
                "WHERE reset_code_hash IS NOT NULL AND reset_expires > ?",
                (now_iso,)).fetchall()
            for email, stored_hash, expires in rows:
                if stored_hash and hmac.compare_digest(stored_hash, _code_hmac(code)):
                    target_email = email
                    break
            if target_email is None:
                _sqlite_conn.rollback()
                raise ValueError("Invalid or expired reset code")
            salt, new_hash = hash_password(new_password)
            _sqlite_conn.execute(
                "UPDATE patient_auth SET password_hash=?, reset_code_hash=NULL, "
                "reset_expires=NULL WHERE email=?",
                (encode_hash(salt, new_hash), target_email))
            if target_email in CREDENTIALS:
                CREDENTIALS[target_email]["password_hash"] = encode_hash(salt, new_hash)
            _sqlite_conn.commit()
    else:
        now_iso = _now_iso()
        for email, entry in list(_CODE_STORE.items()):
            e = entry.get("reset")
            if e and not e["used"] and e["expires"] > now_iso \
                    and hmac.compare_digest(e["hash"], _code_hmac(code)):
                target_email = email
                e["used"] = True
                break
        if target_email is None:
            raise ValueError("Invalid or expired reset code")
        if target_email in CREDENTIALS:
            salt, new_hash = hash_password(new_password)
            CREDENTIALS[target_email]["password_hash"] = encode_hash(salt, new_hash)
    # Revoke all sessions for the identity after a successful reset.
    ses.revoke_all(target_email, "patient")
    return target_email


# ------------------------------------------------------------------ phone OTP

OTP_DIGITS = 6
OTP_TTL_SECONDS = 5 * 60          # 5-minute expiration
OTP_MAX_ATTEMPTS = 5              # max verification attempts per OTP
OTP_RESEND_COOLDOWN = 60          # seconds between resends
OTP_RESEND_HOURLY_LIMIT = 5       # max resends per hour per phone


def _generate_otp() -> str:
    """Six-digit OTP via secrets.randbelow, zero-padded."""
    return f"{secrets.randbelow(10**OTP_DIGITS):0{OTP_DIGITS}d}"


def _ts_from_iso(s: str) -> float:
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
    except Exception:
        return 0.0


def _otp_active(phone: str, channel: str) -> Optional[dict]:
    """Return the current unconsumed OTP row for phone+channel, else None."""
    if DB_PATH:
        with _sqlite_lock:
            _init_sqlite()
            now_iso = _now_iso()
            row = _sqlite_conn.execute(
                "SELECT id, code_hmac, expires_at, attempts, max_attempts, used, resend_count, last_resend_at"
                " FROM otp_challenges WHERE sub=? AND channel=? AND used=0"
                " ORDER BY created_at DESC LIMIT 1",
                (phone, channel)).fetchone()
            if row is None:
                return None
            return {"id": row[0], "hash": row[1], "expires": row[2], "attempts": row[3],
                    "max_attempts": row[4], "used": bool(row[5]),
                    "resend_count": row[6], "last_resend_at": row[7]}
    return _CODE_STORE.get(f"otp:{phone}:{channel}")


def _otp_create(phone: str, channel: str, code: str) -> None:
    """Atomically create/replace an OTP challenge for phone+channel."""
    code_hash = _code_hmac(code)
    now_iso = _now_iso()
    expires = _iso_from_ts(int(_ts()) + OTP_TTL_SECONDS)
    if DB_PATH:
        with _sqlite_lock:
            _init_sqlite()
            _sqlite_conn.execute("BEGIN IMMEDIATE")
            _sqlite_conn.execute(
                "DELETE FROM otp_challenges WHERE sub=? AND channel=? AND used=0",
                (phone, channel))
            _sqlite_conn.execute(
                "INSERT INTO otp_challenges(id,sub,channel,code_hmac,created_at,expires_at,attempts,max_attempts,used,resend_count,last_resend_at)"
                " VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (secrets.token_hex(16), phone, channel, code_hash, now_iso, expires,
                 0, OTP_MAX_ATTEMPTS, 0, 1, now_iso))
            _sqlite_conn.commit()
    _CODE_STORE[f"otp:{phone}:{channel}"] = {"hash": code_hash, "expires": expires,
                                             "used": False, "attempts": 0,
                                             "max_attempts": OTP_MAX_ATTEMPTS,
                                             "resend_count": 1, "last_resend_at": now_iso}


def send_otp(phone: str, channel: str = "sms") -> None:
    """Send a 6-digit OTP to phone. Enforces resend cooldown + hourly limit."""
    phone = _norm_phone(phone)
    now = int(_ts())
    existing = _otp_active(phone, channel)
    if existing and not existing["used"]:
        last_resend = _ts_from_iso(existing.get("last_resend_at") or "0")
        if now - last_resend < OTP_RESEND_COOLDOWN:
            raise ValueError("Please wait before requesting another OTP")
        # hourly limit
        hour_ago = now - 3600
        if last_resend > hour_ago and existing.get("resend_count", 0) >= OTP_RESEND_HOURLY_LIMIT:
            raise ValueError("OTP resend limit reached for this hour")
    code = _generate_otp()
    _otp_create(phone, channel, code)
    if channel == "sms":
        notifier.send_otp_sms(phone, code)
    else:
        notifier.send_verification_email(phone, code)


def verify_otp(phone: str, code: str) -> None:
    """Verify a 6-digit OTP. Single-use; max 5 attempts; replay-proof."""
    phone = _norm_phone(phone)
    now_iso = _now_iso()
    if DB_PATH:
        with _sqlite_lock:
            _init_sqlite()
            _sqlite_conn.execute("BEGIN IMMEDIATE")
            row = _sqlite_conn.execute(
                "SELECT id, code_hmac, expires_at, attempts, max_attempts, used"
                " FROM otp_challenges WHERE sub=? AND channel='sms' AND used=0"
                " ORDER BY created_at DESC LIMIT 1",
                (phone,)).fetchone()
            if row is None:
                _sqlite_conn.rollback()
                raise ValueError("No active OTP for this phone")
            oid, stored_hash, expires, attempts, max_attempts, used = row
            if expires <= now_iso:
                _sqlite_conn.rollback()
                raise ValueError("OTP expired")
            if attempts >= max_attempts:
                _sqlite_conn.execute(
                    "UPDATE otp_challenges SET used=1 WHERE id=?", (oid,))
                _sqlite_conn.commit()
                raise ValueError("OTP verification attempts exhausted")
            if not hmac.compare_digest(stored_hash, _code_hmac(code)):
                _sqlite_conn.execute(
                    "UPDATE otp_challenges SET attempts=attempts+1 WHERE id=?", (oid,))
                _sqlite_conn.commit()
                raise ValueError("Invalid OTP code")
            # success — mark used, verify phone
            _sqlite_conn.execute(
                "UPDATE otp_challenges SET used=1 WHERE id=?", (oid,))
            _sqlite_conn.execute(
                "UPDATE patient_auth SET phone_verified=1, phone_otp_id=? WHERE phone=?",
                (oid, phone))
            _sqlite_conn.commit()
    else:
        entry = _CODE_STORE.get(f"otp:{phone}:sms")
        if not entry or entry["used"] or entry["expires"] <= now_iso:
            raise ValueError("No active OTP for this phone")
        if entry["attempts"] >= entry.get("max_attempts", OTP_MAX_ATTEMPTS):
            entry["used"] = True
            raise ValueError("OTP verification attempts exhausted")
        if not hmac.compare_digest(entry["hash"], _code_hmac(code)):
            entry["attempts"] += 1
            raise ValueError("Invalid OTP code")
        entry["used"] = True
        # mark phone_verified on the matching patient record (keyed by email)
        for rec in CREDENTIALS.values():
            if rec.get("phone") == phone:
                rec["phone_verified"] = 1
                break


def get_patient_by_email(email: str) -> Optional[dict]:
    return CREDENTIALS.get((email or "").lower())


def patient_from_token(token: str) -> Optional[dict]:
    data = _verify_patient_token(token)
    if data is None:
        return None
    return CREDENTIALS.get(data.get("sub"))


def patient_from_token_from_data(token_data: dict) -> Optional[dict]:
    return CREDENTIALS.get((token_data or {}).get("sub"))


if __name__ == "__main__":
    # ponytail: minimal self-check; fails if auth/profile round-trip breaks.
    CREDENTIALS.clear()
    out = signup("demo@prana.ai", "Password123", "Demo Patient", "9876543210", 30, "male")
    assert out["phone"] == "+919876543210" and out["age"] == 30 and out["gender"] == "male"
    out2 = login("9876543210", "Password123")
    assert out2["email"] == "demo@prana.ai" and out2["name"] == "Demo Patient"
    assert login("demo@prana.ai", "Password123")["patient_id"] == out2["patient_id"]
    try:
        login("9876543210", "wrong"); assert False
    except ValueError:
        pass
    print("ok")
