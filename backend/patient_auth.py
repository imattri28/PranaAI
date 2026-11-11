import base64
import hashlib
import hmac
import json
import os
import re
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
            patient_id TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL,
            phone TEXT UNIQUE, age INTEGER, gender TEXT);
        CREATE INDEX IF NOT EXISTS ix_patient_auth_email ON patient_auth(email);
        CREATE INDEX IF NOT EXISTS ix_patient_auth_phone ON patient_auth(phone);
        """)
        # ponytail: cheap migration for existing DBs; add proper migrations when schema churn grows.
        for col, ddl in [("phone", "TEXT"), ("age", "INTEGER"), ("gender", "TEXT")]:
            try:
                _sqlite_conn.execute(f"ALTER TABLE patient_auth ADD COLUMN {col} {ddl}")
            except Exception:
                pass
        _sqlite_conn.commit()


def _load_from_sqlite() -> None:
    if not DB_PATH:
        return
    try:
        _init_sqlite()
        with _sqlite_lock:
            rows = _sqlite_conn.execute(
                "SELECT email,password_hash,patient_id,name,created_at,phone,age,gender "
                "FROM patient_auth").fetchall()
        for email, ph, pid, name, created, phone, age, gender in rows:
            CREDENTIALS[email] = {
                "password_hash": ph, "patient_id": pid, "name": name,
                "created_at": created, "phone": phone, "age": age, "gender": gender,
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
                "INSERT OR REPLACE INTO patient_auth(email,password_hash,patient_id,name,created_at,phone,age,gender) VALUES(?,?,?,?,?,?,?,?)",
                (rec["email"], rec["password_hash"], rec["patient_id"], rec["name"],
                 rec["created_at"], rec.get("phone"), rec.get("age"), rec.get("gender")))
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
            "created_at": rec.get("created_at")}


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
        "password_hash": _pw_hash(password), "patient_id": patient_id,
        "name": name, "created_at": now, "email": email,
        "phone": phone_n, "age": age_n, "gender": gender_n,
    }
    CREDENTIALS[email] = rec
    _persist(rec)
    token = _make_patient_token(email, patient_id)
    return {"token": token, **_public(rec), "expires_in": PATIENT_TTL_SECONDS}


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
    if rec is None or not hmac.compare_digest(rec["password_hash"], _pw_hash(password or "")):
        raise ValueError("Invalid email/phone or password")
    token = _make_patient_token(rec["email"], rec["patient_id"])
    return {"token": token, **_public(rec), "expires_in": PATIENT_TTL_SECONDS}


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
