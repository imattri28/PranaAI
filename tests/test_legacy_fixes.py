"""Regression tests for defects found during the Phase-1 audit of the legacy /api surface.

Each test reproduces a real failure that existed before the fix:
  * POST /api/auth/verify-otp called verify_otp() without the code -> HTTP 500.
  * Password reset stored a bare hash (no "salt:" prefix) -> user locked out after reset.
  * /ws/ambulance used json.loads without importing json -> socket died on first message.
  * A signed token without a session record was accepted forever, ignoring the cutoff.
"""

import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "backend"))

import pytest
from fastapi.testclient import TestClient

import auth_notifications as notifier
import auth_security as sec
import auth_sessions as ses
import main as app_module
import patient_auth as pat
import rate_limiter as rl


@pytest.fixture(autouse=True)
def fresh_auth_state():
    pat.CREDENTIALS.clear()
    ses._MEM.clear()
    rl._default._mem.clear()
    pat._CODE_STORE.clear() if hasattr(pat, "_CODE_STORE") else None
    yield
    pat.CREDENTIALS.clear()
    ses._MEM.clear()
    rl._default._mem.clear()


@pytest.fixture(scope="module")
def client():
    with TestClient(app_module.app) as c:
        yield c


def _signup(client, email="otp@prana.ai", phone="9876500001", password="Password123"):
    r = client.post("/api/patient/signup", json={
        "email": email, "password": password, "name": "Test Patient",
        "phone": phone, "age": 30, "gender": "female",
    })
    assert r.status_code == 200, r.text
    return r.json()


def test_verify_otp_accepts_correct_code_and_rejects_wrong(client, monkeypatch):
    _signup(client)
    sent = {}
    monkeypatch.setattr(notifier, "send_otp_sms", lambda to, code: sent.setdefault("code", code) or True)
    r = client.post("/api/auth/send-otp", json={"phone": "9876500001"})
    assert r.status_code == 200, r.text
    assert "code" in sent

    wrong = "000000" if sent["code"] != "000000" else "111111"
    r = client.post("/api/auth/verify-otp", json={"phone": "9876500001", "code": wrong})
    assert r.status_code == 400, r.text

    r = client.post("/api/auth/verify-otp", json={"phone": "9876500001", "code": sent["code"]})
    assert r.status_code == 200, r.text
    assert r.json() == {"verified": True}

    # Single use: replaying the same code must fail.
    r = client.post("/api/auth/verify-otp", json={"phone": "9876500001", "code": sent["code"]})
    assert r.status_code == 400


def test_password_reset_then_login_with_new_password(client, monkeypatch):
    _signup(client, email="reset@prana.ai", phone="9876500002")
    captured = {}
    monkeypatch.setattr(notifier, "send_reset_email", lambda to, code: captured.setdefault("code", code) or True)
    assert client.post("/api/auth/forgot-password", json={"email": "reset@prana.ai"}).status_code == 200
    assert "code" in captured

    r = client.post("/api/auth/reset-password", json={"code": captured["code"], "new_password": "NewPassword456"})
    assert r.status_code == 200, r.text

    r = client.post("/api/patient/login", json={"email": "reset@prana.ai", "password": "NewPassword456"})
    assert r.status_code == 200, r.text
    r = client.post("/api/patient/login", json={"email": "reset@prana.ai", "password": "Password123"})
    assert r.status_code == 401


def test_ambulance_websocket_answers_ping(client):
    r = client.post("/api/auth/login", json={"username": "staff", "password": os.environ.get("STAFF_PASSWORD", "prana123")})
    assert r.status_code == 200, r.text
    token = r.json()["token"]
    with client.websocket_connect(f"/ws/ambulance/ALL?token={token}") as ws:
        hello = ws.receive_json()
        assert hello["event"] == "CONNECTED"
        ws.send_text('{"type": "ping"}')
        assert ws.receive_json() == {"event": "PONG"}


def test_signed_token_without_session_rejected_after_cutoff(monkeypatch):
    sess = ses.create_session("ghost@prana.ai", role="patient")
    token = sess["token"]
    ses._MEM.clear()  # simulate the session record disappearing
    monkeypatch.setattr(sec, "LEGACY_MIGRATION_CUTOFF", 0)
    assert ses.verify_session(token, "patient") is None


def test_lock_release_requires_staff_owner_or_capability(client):
    r = client.post("/api/sos/dispatch", json={
        "hospital_id": "H-KATRA-NSH", "patient": {"name": "Anon", "age": 50, "sex": "M"},
        "triage": {"esi_level": 1, "mode": "RED", "required_infrastructure": ["icu_bed"]},
        "origin": {"lat": 32.99, "lon": 74.93}, "eta_min": 12})
    assert r.status_code == 201, r.text
    lock = r.json()
    assert lock["release_token"]
    assert client.post(f"/api/locks/{lock['lock_id']}/release").status_code == 401
    assert client.post(f"/api/locks/{lock['lock_id']}/release", headers={"X-Lock-Release-Token": "0" * 32}
                       ).status_code == 401
    ok = client.post(f"/api/locks/{lock['lock_id']}/release", headers={"X-Lock-Release-Token": lock["release_token"]})
    assert ok.status_code == 200 and ok.json()["status"] == "RELEASED"


def test_active_locks_and_er_socket_require_staff(client):
    assert client.get("/api/locks/active").status_code == 401
    import pytest as _pytest
    from starlette.websockets import WebSocketDisconnect

    with _pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/hospital/H-KATRA-NSH") as ws:
            ws.receive_json()
