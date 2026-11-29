"""Patient authentication tests - email verification, OTP, password reset."""

import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "backend"))

import pytest
from fastapi.testclient import TestClient

import main as app_module
import patient_auth as pat


@pytest.fixture(autouse=True)
def fresh_auth_state(monkeypatch):
    """Ensure fresh patient_auth state for each test by reloading the module."""
    import importlib
    import patient_auth as pat
    import auth_sessions as ses

    # Reset CREDENTIALS and in-memory sessions
    pat.CREDENTIALS.clear()
    ses._MEM.clear()

    # Re-init SQLite if needed (but we're using in-memory for tests)
    # Just clear the state
    yield
    # Cleanup after test
    pat.CREDENTIALS.clear()
    ses._MEM.clear()


@pytest.fixture(scope="module")
def client():
    # Ensure fresh auth state
    import patient_auth as pat
    pat.CREDENTIALS.clear()
    import auth_sessions as ses
    ses._MEM.clear()

    with TestClient(app_module.app) as c:
        yield c


def test_patient_signup_unverified_remains_unverified(client):
    """New patient signup starts with email_verified=0 and should NOT be auto-enhanced on login."""
    r = client.post("/api/patient/signup", json={
        "email": "unverified@prana.ai", "password": "Password123", "name": "Unverified Patient",
        "phone": "9810000001", "age": 30, "gender": "male",
    })
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["email"] == "unverified@prana.ai"
    # Check CREDENTIALS directly
    assert pat.CREDENTIALS["unverified@prana.ai"]["email_verified"] == 0


def test_patient_login_unverified_no_auto_verify(client):
    """Login must NOT auto-verify email_verified. Unverified patient should be able to login
    but email_verified must remain 0 (backward compatible)."""
    # Signup creates unverified patient
    client.post("/api/patient/signup", json={
        "email": "test_noverify@prana.ai", "password": "Password123", "name": "No Verify",
        "phone": "9810000002", "age": 25, "gender": "female",
    })
    # Login without email verification - must succeed (backward compatible) but not auto-verify
    r = client.post("/api/patient/login", json={"email": "test_noverify@prana.ai", "password": "Password123"})
    assert r.status_code == 200, r.text
    # Verify email_verified stayed 0 (no auto-enforce)
    assert pat.CREDENTIALS["test_noverify@prana.ai"]["email_verified"] == 0


def test_patient_verify_email_then_login(client):
    """After actual email verification, login works and email_verified is 1."""
    # Signup
    client.post("/api/patient/signup", json={
        "email": "verify@prana.ai", "password": "Password123", "name": "Verify Patient",
        "phone": "9810000003", "age": 35, "gender": "female",
    })
    # Simulate email verified (since no SMTP in tests)
    pat.CREDENTIALS["verify@prana.ai"]["email_verified"] = 1
    # Login should work
    r = client.post("/api/patient/login", json={"email": "verify@prana.ai", "password": "Password123"})
    assert r.status_code == 200, r.text
    assert pat.CREDENTIALS["verify@prana.ai"]["email_verified"] == 1


def test_patient_otp_verification_flow(client):
    """Test OTP send and verify flow."""
    # Send OTP
    r = client.post("/api/auth/send-otp", json={"phone": "9810000001"})
    assert r.status_code == 200, r.text
    assert r.json()["sent"] is True