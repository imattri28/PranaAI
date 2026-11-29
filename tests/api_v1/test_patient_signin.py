"""Patient sign-in without SMS: email one-time codes and Google (OAuth 2.0 / OpenID Connect with PKCE)."""

from __future__ import annotations

import re
import time
from urllib.parse import parse_qs, urlparse

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from prana.core.rbac import Role
from prana.identity import patient_login

from .conftest import PASSWORD

CLIENT_ID = "test-client.apps.googleusercontent.com"


def _code(sms, email):
    for to, _subject, body in reversed(sms.mail.sent):
        if to == email:
            return re.search(r"\b(\d{6})\b", body).group(1)
    raise AssertionError(f"no email to {email}")


# ------------------------------------------------------------------ email codes
def test_email_code_creates_patient_and_signs_in(client, sms):
    r = client.post("/api/v1/auth/email/request", json={"email": "Asha.Devi@Example.com"})
    assert r.status_code == 200 and r.json()["sent"] is True and r.json()["delivery"] == "email"
    code = _code(sms, "asha.devi@example.com")
    bad = client.post("/api/v1/auth/email/verify", json={"email": "asha.devi@example.com", "code": "000000",
                                                         "full_name": "Asha Devi", "accept_terms": True})
    assert bad.status_code == 422 and bad.json()["error"]["details"]["attempts_left"] == 4
    ok = client.post("/api/v1/auth/email/verify", json={"email": "asha.devi@example.com", "code": code,
                                                        "full_name": "Asha Devi", "accept_terms": True})
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert body["is_new_user"] is True and body["user"]["email"] == "asha.devi@example.com"
    assert [r["role"] for r in body["user"]["roles"]] == ["PATIENT"] and body["user"]["phone"] is None
    assert "prana_rt" in ok.cookies
    # Codes are single use.
    again = client.post("/api/v1/auth/email/verify", json={"email": "asha.devi@example.com", "code": code})
    assert again.status_code == 422 and again.json()["error"]["code"] == "OTP_EXPIRED"


def test_email_code_cooldown_and_validation(client, sms):
    assert client.post("/api/v1/auth/email/request", json={"email": "not-an-email"}).status_code == 422
    assert client.post("/api/v1/auth/email/request", json={"email": "ravi@example.com"}).status_code == 200
    r = client.post("/api/v1/auth/email/request", json={"email": "ravi@example.com"})
    assert r.status_code == 429 and r.json()["error"]["code"] == "OTP_COOLDOWN"


def test_staff_cannot_use_email_codes(client, sms, factory):
    staff = factory.user(Role.HOSPITAL_ADMIN, hospital=factory.hospital(), login=False)
    client.post("/api/v1/auth/email/request", json={"email": staff.email})
    r = client.post("/api/v1/auth/email/verify", json={"email": staff.email, "code": _code(sms, staff.email)})
    assert r.status_code == 403 and r.json()["error"]["code"] == "STAFF_LOGIN_REQUIRED"
    # The password route still works for them.
    assert client.post("/api/v1/auth/login", json={"email": staff.email, "password": PASSWORD}).status_code == 200


def test_email_patient_must_give_a_contact_phone_for_requests(client, sms, factory):
    client.post("/api/v1/auth/email/request", json={"email": "meera@example.com"})
    tok = client.post("/api/v1/auth/email/verify", json={
        "email": "meera@example.com", "code": _code(sms, "meera@example.com"), "full_name": "Meera",
        "accept_terms": True}).json()["access_token"]
    h = {"Authorization": f"Bearer {tok}"}
    hospital = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=hospital)
    r = client.post("/api/v1/referrals", headers=h, json={"hospital_id": str(hospital.id), "share_consent": True})
    assert r.status_code == 422 and r.json()["error"]["code"] == "CONTACT_PHONE_REQUIRED"
    r = client.post("/api/v1/referrals", headers=h, json={"hospital_id": str(hospital.id), "share_consent": True,
                                                         "contact_phone": "9876512345"})
    assert r.status_code == 201, r.text
    seen = client.get(f"/api/v1/hospitals/{hospital.id}/referrals", headers=admin.headers).json()["items"][0]
    assert seen["patient"]["contact_phone"] == "+919876512345" and seen["patient"]["phone_verified"] is False


# ------------------------------------------------------------------ Google
@pytest.fixture
def google(monkeypatch):
    from prana.core.config import get_settings

    s = get_settings()
    monkeypatch.setattr(s, "google_oauth_client_id", CLIENT_ID)
    monkeypatch.setattr(s, "google_oauth_client_secret", "test-secret")
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    class FakeJwks:
        def get_signing_key_from_jwt(self, _raw):
            return type("K", (), {"key": key.public_key()})()

    monkeypatch.setattr(patient_login, "_jwks", FakeJwks())
    state = {"claims": {}}

    def fake_exchange(code, verifier):
        assert code == "auth-code" and len(verifier) >= 43
        now = int(time.time())
        claims = {"iss": "https://accounts.google.com", "aud": CLIENT_ID, "iat": now, "exp": now + 300,
                  "sub": "google-sub-1", "email": "kabir@example.com", "email_verified": True, "name": "Kabir Khan",
                  "nonce": state["nonce"], **state["claims"]}
        return {"id_token": jwt.encode(claims, key, algorithm="RS256")}

    monkeypatch.setattr(patient_login, "exchange_code", fake_exchange)
    return state


def _start(client, google_state, return_to="/care?mode=emergency"):
    r = client.get("/api/v1/auth/oauth/google/start", params={"return_to": return_to}, follow_redirects=False)
    assert r.status_code == 303
    url = urlparse(r.headers["location"])
    q = parse_qs(url.query)
    assert url.netloc == "accounts.google.com" and q["code_challenge_method"] == ["S256"]
    assert q["scope"] == ["openid email profile"] and q["redirect_uri"][0].endswith("/api/v1/auth/oauth/google/callback")
    google_state["nonce"] = q["nonce"][0]
    return q["state"][0]


def test_providers_reports_google_only_when_configured(client, google):
    assert client.get("/api/v1/auth/providers").json() == {"phone": True, "email": True, "google": True}


def test_google_not_configured_redirects_with_error(client):
    r = client.get("/api/v1/auth/oauth/google/start", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/care/login?oauth_error=OAUTH_NOT_CONFIGURED"


def test_google_sign_in_creates_then_reuses_the_patient(client, google):
    state = _start(client, google)
    r = client.get("/api/v1/auth/oauth/google/callback", params={"code": "auth-code", "state": state},
                   follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/care?mode=emergency", r.headers.get("location")
    assert "prana_rt" in r.cookies
    me = client.post("/api/v1/auth/refresh", headers={"X-Prana-CSRF": r.cookies["prana_csrf"]}).json()
    assert me["user"]["email"] == "kabir@example.com" and me["user"]["full_name"] == "Kabir Khan"
    first_id = me["user"]["id"]
    # Second sign-in with the same Google account -> same patient.
    state = _start(client, google)
    r = client.get("/api/v1/auth/oauth/google/callback", params={"code": "auth-code", "state": state},
                   follow_redirects=False)
    me2 = client.post("/api/v1/auth/refresh", headers={"X-Prana-CSRF": r.cookies["prana_csrf"]}).json()
    assert me2["user"]["id"] == first_id


def test_google_links_to_an_existing_email_patient(client, sms, google):
    client.post("/api/v1/auth/email/request", json={"email": "kabir@example.com"})
    first = client.post("/api/v1/auth/email/verify", json={
        "email": "kabir@example.com", "code": _code(sms, "kabir@example.com"), "full_name": "Kabir",
        "accept_terms": True}).json()["user"]["id"]
    state = _start(client, google)
    r = client.get("/api/v1/auth/oauth/google/callback", params={"code": "auth-code", "state": state},
                   follow_redirects=False)
    me = client.post("/api/v1/auth/refresh", headers={"X-Prana-CSRF": r.cookies["prana_csrf"]}).json()
    assert me["user"]["id"] == first


@pytest.mark.parametrize("override,params,expected", [
    ({}, {"code": "auth-code", "state": "wrong"}, "OAUTH_STATE_MISMATCH"),
    ({}, {"error": "access_denied", "state": "x"}, "OAUTH_CANCELLED"),
    ({"email_verified": False}, None, "OAUTH_EMAIL_UNVERIFIED"),
    ({"aud": "someone-else"}, None, "OAUTH_TOKEN_INVALID"),
    ({"iss": "https://evil.example.com"}, None, "OAUTH_TOKEN_INVALID"),
    ({"nonce": "replayed"}, None, "OAUTH_TOKEN_INVALID"),
])
def test_google_callback_rejects_bad_responses(client, google, override, params, expected):
    state = _start(client, google)
    google["claims"] = override
    r = client.get("/api/v1/auth/oauth/google/callback", params=params or {"code": "auth-code", "state": state},
                   follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == f"/care/login?oauth_error={expected}"
    assert "prana_rt" not in r.cookies


def test_google_callback_without_state_cookie_fails(client, google):
    _start(client, google)
    client.cookies.clear()
    r = client.get("/api/v1/auth/oauth/google/callback", params={"code": "auth-code", "state": "x"},
                   follow_redirects=False)
    assert r.headers["location"] == "/care/login?oauth_error=OAUTH_STATE_EXPIRED"


def test_google_refuses_staff_accounts_and_open_redirects(client, google, factory):
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=factory.hospital(), login=False)
    state = _start(client, google, return_to="//evil.example.com/steal")
    google["claims"] = {"email": staff.email, "sub": "google-sub-staff"}
    r = client.get("/api/v1/auth/oauth/google/callback", params={"code": "auth-code", "state": state},
                   follow_redirects=False)
    assert r.headers["location"] == "/care/login?oauth_error=STAFF_LOGIN_REQUIRED"
    assert patient_login.safe_return_to("//evil.example.com") == "/care"
    assert patient_login.safe_return_to("https://evil.example.com") == "/care"
    assert patient_login.safe_return_to("/care/referrals") == "/care/referrals"


def test_hospital_staff_cannot_sign_in_with_a_phone_code(client, sms, factory, db):
    """Regression: plain HOSPITAL_STAFF (not in PRIVILEGED_ROLES) used to get a staff session from phone OTP alone."""
    from prana.identity.models import User

    staff = factory.user(Role.HOSPITAL_STAFF, hospital=factory.hospital(), login=False)
    u = db.get(User, staff.user_id)
    u.phone = "+919811122233"
    db.commit()
    client.post("/api/v1/auth/otp/request", json={"phone": "9811122233"})
    r = client.post("/api/v1/auth/otp/verify", json={"phone": "9811122233", "code": sms.last_code("+919811122233")})
    assert r.status_code == 403 and r.json()["error"]["code"] == "STAFF_LOGIN_REQUIRED"
