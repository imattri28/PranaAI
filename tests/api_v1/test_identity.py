"""Authentication: OTP, password + MFA, refresh rotation & reuse detection, lockout, RBAC on /me."""

from __future__ import annotations

import pyotp
import pytest
from sqlalchemy import select

from prana.core.rbac import Role
from prana.identity.models import OtpChallenge, User

from .conftest import PASSWORD


def _otp(client, sms, phone="9876543210"):
    r = client.post("/api/v1/auth/otp/request", json={"phone": phone})
    assert r.status_code == 200, r.text
    return sms.last_code("+91" + phone[-10:])


def test_patient_otp_signup_creates_patient_with_consent(client, sms, db):
    code = _otp(client, sms)
    r = client.post("/api/v1/auth/otp/verify",
                    json={"phone": "+91 98765 43210", "code": code, "full_name": "Asha Devi", "accept_terms": True})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["is_new_user"] is True
    assert body["user"]["phone"] == "+919876543210"
    assert [x["role"] for x in body["user"]["roles"]] == ["PATIENT"]
    assert "prana_rt" in r.cookies and "prana_csrf" in r.cookies
    # Only a keyed hash of the code is stored.
    ch = db.execute(select(OtpChallenge)).scalars().one()
    assert code not in ch.code_hash and ch.consumed_at is not None

    me = client.get("/api/v1/me", headers={"Authorization": f"Bearer {body['access_token']}"})
    assert me.status_code == 200 and me.json()["full_name"] == "Asha Devi"


def test_new_patient_must_accept_terms(client, sms):
    code = _otp(client, sms)
    r = client.post("/api/v1/auth/otp/verify", json={"phone": "9876543210", "code": code, "full_name": "X Y"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "TERMS_REQUIRED"


def test_otp_wrong_code_counts_attempts_and_locks_challenge(client, sms):
    code = _otp(client, sms)
    wrong = "000000" if code != "000000" else "111111"
    for i in range(5):
        r = client.post("/api/v1/auth/otp/verify", json={"phone": "9876543210", "code": wrong})
        assert r.status_code == 422
        assert r.json()["error"]["code"] == "OTP_INVALID"
    r = client.post("/api/v1/auth/otp/verify", json={"phone": "9876543210", "code": code, "accept_terms": True,
                                                    "full_name": "Asha"})
    assert r.json()["error"]["code"] == "OTP_ATTEMPTS_EXCEEDED"


def test_otp_resend_cooldown(client, sms):
    _otp(client, sms)
    r = client.post("/api/v1/auth/otp/request", json={"phone": "9876543210"})
    assert r.status_code == 429 and r.json()["error"]["code"] == "OTP_COOLDOWN"
    assert "Retry-After" in r.headers


@pytest.mark.parametrize("phone", ["12345", "5876543210", "98765432101", "abcdefghij"])
def test_invalid_phone_rejected(client, phone):
    r = client.post("/api/v1/auth/otp/request", json={"phone": phone})
    assert r.status_code == 422
    assert r.json()["error"]["code"] in ("PHONE_INVALID", "VALIDATION_ERROR")
    assert r.json()["error"]["request_id"]


def test_staff_password_login_and_wrong_password(client, factory):
    h = factory.hospital()
    actor = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    assert client.get("/api/v1/me", headers=actor.headers).status_code == 200
    r = client.post("/api/v1/auth/login", json={"email": actor.email, "password": "wrong-password"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "INVALID_CREDENTIALS"
    r = client.post("/api/v1/auth/login", json={"email": "nobody@example.com", "password": PASSWORD})
    assert r.status_code == 401 and r.json()["error"]["code"] == "INVALID_CREDENTIALS"


def test_account_lockout_after_repeated_failures(client, factory):
    actor = factory.user(Role.PLATFORM_ADMIN, login=False)
    for _ in range(5):
        client.post("/api/v1/auth/login", json={"email": actor.email, "password": "nope"})
    r = client.post("/api/v1/auth/login", json={"email": actor.email, "password": PASSWORD})
    assert r.status_code == 401 and r.json()["error"]["code"] == "ACCOUNT_LOCKED"


def test_mfa_challenge_flow(client, factory):
    actor = factory.user(Role.PLATFORM_ADMIN, mfa=True, login=False)
    r = client.post("/api/v1/auth/login", json={"email": actor.email, "password": PASSWORD})
    assert r.status_code == 200 and r.json()["mfa_required"] is True
    challenge = r.json()["mfa_token"]
    bad = client.post("/api/v1/auth/mfa/verify", json={"mfa_token": challenge, "code": "000000"})
    assert bad.status_code == 401
    ok = client.post("/api/v1/auth/mfa/verify",
                     json={"mfa_token": challenge, "code": pyotp.TOTP(actor.totp_secret).now()})
    assert ok.status_code == 200 and ok.json()["mfa_verified"] is True
    # A challenge token is not an access token.
    assert client.get("/api/v1/me", headers={"Authorization": f"Bearer {challenge}"}).status_code == 401


def test_mfa_required_for_privileged_roles_when_enforced(client, factory, monkeypatch):
    from prana.core.config import get_settings

    monkeypatch.setattr(get_settings(), "require_mfa", True)
    actor = factory.user(Role.PLATFORM_ADMIN)  # no MFA enrolled
    # /me is allowed so the UI can route to enrolment; everything else is blocked.
    assert client.get("/api/v1/me", headers=actor.headers).status_code == 200
    r = client.post("/api/v1/realtime/ticket", headers=actor.headers)
    assert r.status_code == 403 and r.json()["error"]["code"] == "MFA_REQUIRED"
    # Enrol and activate -> new MFA-verified session works.
    setup = client.post("/api/v1/auth/mfa/setup", headers=actor.headers).json()
    act = client.post("/api/v1/auth/mfa/activate", headers=actor.headers,
                      json={"code": pyotp.TOTP(setup["secret"]).now()})
    assert act.status_code == 200, act.text
    new_headers = {"Authorization": f"Bearer {act.json()['access_token']}"}
    assert client.post("/api/v1/realtime/ticket", headers=new_headers).status_code == 200
    # Patients are never forced into MFA.
    patient = factory.patient()
    assert client.post("/api/v1/realtime/ticket", headers=patient.headers).status_code == 200


def test_refresh_rotation_requires_csrf_and_detects_reuse(client, factory):
    factory.patient()
    old_rt = client.cookies.get("prana_rt")
    csrf = client.cookies.get("prana_csrf")
    assert client.post("/api/v1/auth/refresh").status_code == 403  # no CSRF header
    r = client.post("/api/v1/auth/refresh", headers={"X-Prana-CSRF": csrf})
    assert r.status_code == 200, r.text
    new_rt = client.cookies.get("prana_rt")
    assert new_rt and new_rt != old_rt
    # Replaying the rotated token revokes the whole family, including the newest token.
    client.cookies.set("prana_rt", old_rt, path="/api/v1/auth")
    csrf = client.cookies.get("prana_csrf")
    r = client.post("/api/v1/auth/refresh", headers={"X-Prana-CSRF": csrf})
    assert r.status_code == 401 and r.json()["error"]["code"] == "REFRESH_REUSED"
    client.cookies.set("prana_rt", new_rt, path="/api/v1/auth")
    client.cookies.set("prana_csrf", "x", path="/")
    r = client.post("/api/v1/auth/refresh", headers={"X-Prana-CSRF": "x"})
    assert r.status_code == 401


def test_logout_revokes_refresh(client, factory):
    factory.patient()
    csrf = client.cookies.get("prana_csrf")
    rt = client.cookies.get("prana_rt")
    assert client.post("/api/v1/auth/logout", headers={"X-Prana-CSRF": csrf}).status_code == 204
    client.cookies.set("prana_rt", rt, path="/api/v1/auth")
    client.cookies.set("prana_csrf", "y", path="/")
    assert client.post("/api/v1/auth/refresh", headers={"X-Prana-CSRF": "y"}).status_code == 401


def test_disabled_user_rejected_immediately(client, factory, db):
    h = factory.hospital()
    actor = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    db.get(User, actor.user_id).status = "DISABLED"
    db.commit()
    assert client.get("/api/v1/me", headers=actor.headers).status_code == 401


def test_tampered_or_garbage_token(client):
    for tok in ["garbage", "a.b.c", "Bearer"]:
        r = client.get("/api/v1/me", headers={"Authorization": f"Bearer {tok}"})
        assert r.status_code == 401


def test_invite_flow_sets_password_once(client, factory, db, sms):
    from prana.core.rbac import Principal
    from prana.identity import service

    h = factory.hospital()
    admin = factory.user(Role.PLATFORM_ADMIN)
    user, token = service.create_staff_user(db, actor=Principal(user_id=admin.user_id), email="New.Staff@Example.com",
                                            full_name="New Staff", role=Role.HOSPITAL_STAFF, hospital_id=h.id)
    db.commit()
    assert user.email == "new.staff@example.com" and user.status == "PENDING"
    weak = client.post("/api/v1/auth/invite/accept", json={"token": token, "password": "aaaaaaaaaa"})
    assert weak.status_code == 422 and weak.json()["error"]["code"] == "PASSWORD_WEAK"
    assert client.post("/api/v1/auth/invite/accept", json={"token": token, "password": PASSWORD}).status_code == 204
    again = client.post("/api/v1/auth/invite/accept", json={"token": token, "password": PASSWORD + "x"})
    assert again.status_code == 422 and again.json()["error"]["code"] == "INVITE_USED"
    assert client.post("/api/v1/auth/login", json={"email": "new.staff@example.com", "password": PASSWORD}
                       ).status_code == 200


def test_health_reports_database(client):
    r = client.get("/api/v1/health")
    assert r.status_code == 200
    assert r.json()["checks"]["database"]["ok"] is True
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    from .conftest import BACKEND

    cfg = Config(f"{BACKEND}/alembic.ini")
    cfg.set_main_option("script_location", f"{BACKEND}/migrations")
    head = ScriptDirectory.from_config(cfg).get_current_head()
    assert r.json()["checks"]["database"]["migration"] == head


def test_platform_admin_manages_authorities_and_reads_audit(client, factory):
    admin = factory.user(Role.PLATFORM_ADMIN)
    r = client.post("/api/v1/admin/users", headers=admin.headers, json={
        "email": "dho.udhampur@example.com", "full_name": "DHO Udhampur", "role": "DISTRICT_AUTHORITY",
        "district_code": "JK-UDH"})
    assert r.status_code == 201, r.text
    assert client.post("/api/v1/admin/users", headers=admin.headers, json={
        "email": "x@example.com", "full_name": "No scope", "role": "STATE_AUTHORITY"}).status_code == 422
    users = client.get("/api/v1/admin/users?q=udhampur", headers=admin.headers).json()
    assert users["total"] == 1 and users["items"][0]["roles"][0]["district"] == "Udhampur"
    audit = client.get("/api/v1/admin/audit?action=role.", headers=admin.headers).json()
    assert audit["total"] >= 1 and audit["items"][0]["action"] == "role.granted"
    assert client.get("/api/v1/admin/audit/verify", headers=admin.headers).json()["ok"] is True
    uid = users["items"][0]["id"]
    assert client.post(f"/api/v1/admin/users/{uid}/status?status=DISABLED", headers=admin.headers
                       ).json()["status"] == "DISABLED"
    # Non-admins are refused.
    patient = factory.patient()
    assert client.get("/api/v1/admin/users", headers=patient.headers).status_code == 403
    assert client.get("/api/v1/admin/audit", headers=patient.headers).status_code == 403


def test_totp_code_cannot_be_replayed(client, factory):
    actor = factory.user(Role.PLATFORM_ADMIN, mfa=True)  # factory already consumed the current code once
    code = pyotp.TOTP(actor.totp_secret).now()
    challenge = client.post("/api/v1/auth/login", json={"email": actor.email, "password": PASSWORD}).json()["mfa_token"]
    r = client.post("/api/v1/auth/mfa/verify", json={"mfa_token": challenge, "code": code})
    assert r.status_code == 401 and r.json()["error"]["code"] == "MFA_CODE_INVALID"


def test_forwarded_for_ignored_unless_proxy_trusted(client, monkeypatch):
    from prana.core.config import get_settings
    from prana.core import context

    seen = {}
    real = context.current_client_ip

    def spy():
        seen["ip"] = real()
        return seen["ip"]

    monkeypatch.setattr("prana.identity.router.current_client_ip", spy)
    client.post("/api/v1/auth/login", json={"email": "a@example.com", "password": "x"},
                headers={"X-Forwarded-For": "6.6.6.6"})
    assert seen["ip"] != "6.6.6.6"
    monkeypatch.setattr(get_settings(), "trust_proxy", True)
    client.post("/api/v1/auth/login", json={"email": "a@example.com", "password": "x"},
                headers={"X-Forwarded-For": "6.6.6.6, 10.1.2.3"})
    assert seen["ip"] == "10.1.2.3"  # right-most hop is the one our proxy appended
