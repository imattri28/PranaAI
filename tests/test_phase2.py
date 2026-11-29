"""Prana AI — Phase 2 feature tests (Family Circle, Ambulance, Conversational Triage, OSRM).

Run from the repo root:   python -m pytest tests/test_phase2.py -v
These tests never require Gemini or OSRM to be reachable — both features degrade to
deterministic fallbacks (rule triage / haversine routing) by design (R-02).
"""
import os
import sys

import pytest
from fastapi.testclient import TestClient

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "backend"))

import main as app_module  # noqa: E402
import patient_auth as pat  # noqa: E402


@pytest.fixture(autouse=True)
def fresh_auth_state(monkeypatch):
    """Ensure fresh patient_auth and rate_limiter state for each test."""
    import importlib
    import patient_auth as pat
    import auth_sessions as ses
    import rate_limiter as rl

    # Reset CREDENTIALS, sessions, and rate limiter
    pat.CREDENTIALS.clear()
    ses._MEM.clear()
    rl._default._mem.clear()

    yield
    # Cleanup after test
    pat.CREDENTIALS.clear()
    ses._MEM.clear()
    rl._default._mem.clear()


@pytest.fixture(scope="module")
def client():
    with TestClient(app_module.app) as c:
        yield c


@pytest.fixture(scope="module")
def staff_token(client):
    r = client.post("/api/auth/login", json={"username": "staff", "password": "prana123"})
    assert r.status_code == 200, r.text
    return r.json()["token"]


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


# ------------------------------------------------------------- Family Emergency Circle

def test_circle_lifecycle(client, staff_token):
    # Create
    r = client.post("/api/circle/create", json={"owner_phone": "9876543210", "name": "Ravi", "relation": "Self"})
    assert r.status_code == 200, r.text
    circle = r.json()
    assert circle["circle_id"].startswith("CIR-")
    cid = circle["circle_id"]
    assert circle["members"][0]["phone"] == "9876543210"

    # Add member
    r = client.post(f"/api/circle/{cid}/member?phone=9876543210",
                    json={"phone": "9876543211", "name": "Priya", "relation": "Spouse"},
                    headers=_auth(staff_token))
    assert r.status_code == 200, r.text
    assert len(r.json()["members"]) == 2

    # Lookup by phone
    r = client.get("/api/circle/by-phone/9876543211")
    assert r.status_code == 200 and r.json()["circle_id"] == cid

    # Update health profile
    r = client.put(f"/api/circle/{cid}/health?phone=9876543210",
                   json={"conditions": ["Hypertension"], "allergies": ["Penicillin"],
                         "medications": ["Amlodipine 5mg"], "blood_group": "O+"},
                   headers=_auth(staff_token))
    assert r.status_code == 200, r.text
    assert r.json()["health_profile"]["blood_group"] == "O+"

    # Get WS token
    r = client.post(f"/api/circle/{cid}/token?phone=9876543210", headers=_auth(staff_token))
    assert r.status_code == 200 and r.json()["token"]


def test_circle_sos_triggers_triage(client, staff_token):
    r = client.post("/api/circle/create", json={"owner_phone": "9800000001", "name": "Asha"})
    cid = r.json()["circle_id"]

    r = client.post("/api/circle/sos", json={
        "circle_id": cid,
        "triggered_by": "9800000001",
        "location": {"lat": 32.991, "lon": 74.932},
        "triage_text": "chest pain and sweating since 20 minutes",
        "age": 58,
    })
    assert r.status_code == 200, r.text
    event = r.json()
    assert event["status"] == "ACTIVE"
    assert event["triage_result"] is not None
    assert event["triage_result"]["esi_level"] <= 2      # cardiac → RED
    assert event["hospital_recommendation"]["recommendations"]

    # Resolve
    r = client.post(f"/api/circle/sos/{event['event_id']}/resolve?resolved_by=9800000001",
                    headers=_auth(staff_token))
    assert r.status_code == 200 and r.json()["status"] == "RESOLVED"


def test_circle_owner_check_enforced(client):
    r = client.post("/api/circle/create", json={"owner_phone": "9811111111", "name": "X"})
    cid = r.json()["circle_id"]
    # non-owner phone → 403 (owner-only mutation)
    r = client.post(f"/api/circle/{cid}/member?phone=9899999999",
                    json={"phone": "9822222222", "name": "Y", "relation": "Friend"})
    assert r.status_code == 403
    # owner can add
    r = client.post(f"/api/circle/{cid}/member?phone=9811111111",
                    json={"phone": "9822222222", "name": "Y", "relation": "Friend"})
    assert r.status_code == 200


# --------------------------------------------------------------- Ambulance tracking

def test_ambulance_fleet_and_mission(client, staff_token):
    r = client.get("/api/ambulance")
    assert r.status_code == 200
    units = r.json()
    assert len(units) >= 1                    # demo units seeded in lifespan
    unit_id = units[0]["unit_id"]

    # Dispatch requires staff auth
    r = client.post("/api/ambulance/dispatch", json={
        "unit_id": unit_id, "hospital_id": "H-KATRA-NSH",
        "origin": {"lat": 32.991, "lon": 74.932},
        "destination": {"lat": 33.0168, "lon": 74.9555},
        "patient_info": {"name": "Demo"}, "triage": {"esi_level": 2}, "eta_min": 9,
    })
    assert r.status_code == 401
    r = client.post("/api/ambulance/dispatch", headers=_auth(staff_token), json={
        "unit_id": unit_id, "hospital_id": "H-KATRA-NSH",
        "origin": {"lat": 32.991, "lon": 74.932},
        "destination": {"lat": 33.0168, "lon": 74.9555},
        "patient_info": {"name": "Demo"}, "triage": {"esi_level": 2}, "eta_min": 9,
    })
    assert r.status_code == 200, r.text
    mission = r.json()
    mid = mission["mission_id"]
    assert mission["status"] == "DISPATCHED"

    # Location ping (no auth — ambulance MDT pushes GPS)
    r = client.post(f"/api/ambulance/{unit_id}/location",
                    json={"lat": 33.0100, "lon": 74.9500, "speed_kmh": 55})
    assert r.status_code == 200, r.text

    # Active missions list
    r = client.get("/api/ambulance/missions")
    assert r.status_code == 200
    assert any(m["mission_id"] == mid for m in r.json())

    # Complete
    r = client.post(f"/api/ambulance/mission/{mid}/complete", headers=_auth(staff_token))
    assert r.status_code == 200 and r.json()["status"] == "COMPLETED"


# --------------------------------------------------------- Conversational triage

def test_triage_chat_falls_back_without_gemini(client):
    """With no GEMINI_API_KEY the chat must still return a usable response (R-02)."""
    r = client.post("/api/triage/chat/start", json={
        "session_id": "p2-test-1", "initial_text": "severe chest pain and sweating"
    })
    assert r.status_code == 200, r.text
    body = r.json()
    # Either a question (Gemini) or a fallback response/result — never an error.
    assert "response" in body or body.get("completed")


def test_triage_chat_state_and_clear(client):
    client.post("/api/triage/chat/start", json={"session_id": "p2-test-2", "initial_text": "fever"})
    r = client.get("/api/triage/chat/p2-test-2")
    assert r.status_code == 200 and r.json()["session_id"] == "p2-test-2"
    r = client.delete("/api/triage/chat/p2-test-2")
    assert r.status_code == 200
    r = client.get("/api/triage/chat/p2-test-2")
    assert r.status_code == 404


# ------------------------------------------------------------------- OSRM routing

def test_osrm_health_and_fallback(client):
    r = client.get("/api/route/osrm/health")
    assert r.status_code == 200
    assert "healthy" in r.json()          # False in CI (no OSRM) — must not error

    r = client.get("/api/route/road", params={
        "origin_lat": 32.991, "origin_lon": 74.932,
        "dest_lat": 33.0168, "dest_lon": 74.9555, "gradient": 5.0,
    })
    assert r.status_code == 200, r.text
    route = r.json()
    assert route["source"] in ("osrm", "haversine_fallback")
    assert route["distance_km"] > 0 and route["duration_min"] > 0
    assert len(route["geometry"]) >= 2


# ------------------------------------------------- Existing contract still intact

def test_existing_triage_and_route_unaffected(client):
    r = client.post("/api/triage", json={"text": "seene mein dard aur paseena", "age": 58})
    assert r.status_code == 200
    assert r.json()["esi_level"] <= 2 and r.json()["mode"] == "RED"

    r = client.post("/api/route", json={
        "lat": 32.991, "lon": 74.932, "mode": "RED", "esi_level": 2,
        "required_infrastructure": ["icu_bed", "cath_lab", "cardiologist"],
    })
    assert r.status_code == 200
    assert r.json()["recommendations"]


# ----------------------------------------------------------- Patient auth

def test_patient_signup_and_login(client):
    r = client.post("/api/patient/signup", json={
        "email": "ravi@prana.ai", "password": "Password123", "name": "Ravi Sharma",
        "phone": "9810000001", "age": 30, "gender": "male",
    })
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["patient_id"].startswith("PAT-")
    assert body["email"] == "ravi@prana.ai"
    assert body["phone"] == "+919810000001"

    # duplicate email -> 400
    r = client.post("/api/patient/signup", json={
        "email": "ravi@prana.ai", "password": "Password123", "name": "Ravi Sharma",
        "phone": "9810000001", "age": 30, "gender": "male",
    })
    assert r.status_code == 400

    # login -> token
    r = client.post("/api/patient/login", json={"email": "ravi@prana.ai", "password": "Password123"})
    assert r.status_code == 200, r.text
    tok = r.json()["token"]
    assert tok

    # wrong password -> 401
    r = client.post("/api/patient/login", json={"email": "ravi@prana.ai", "password": "WrongPass"})
    assert r.status_code == 401

    # verify email (bypass mock email), then me endpoint
    if "ravi@prana.ai" in pat.CREDENTIALS:
        pat.CREDENTIALS["ravi@prana.ai"]["email_verified"] = 1
    r = client.get("/api/patient/me", headers=_auth(tok))
    assert r.status_code == 200, r.text
    assert r.json()["email"] == "ravi@prana.ai"


def _patient_token(client, email, password, name, phone="9876543210"):
    # Sign up a new patient
    r = client.post("/api/patient/signup", json={
        "email": email, "password": password, "name": name,
        "phone": phone, "age": 30, "gender": "male",
    })
    # Report signup failure explicitly rather than hiding it behind a login failure
    assert r.status_code == 200, f"Signup failed: {r.text}"
    # Note: Do NOT manually set email_verified here � the signup flow sets
    # email_verified=0 for new registrations. Login works with unverified accounts
    # (backward-compatible behavior), and email verification is handled by the
    # verify_email endpoint.
    r = client.post("/api/patient/login", json={"email": email, "password": password})
    assert r.status_code == 200, f"Login failed: {r.text}"
    return r.json()["token"]


def test_patient_lock_scoping_and_release(client):
    # Sign up and log in patients; then verify their emails so they can hold locks
    alice_tok = _patient_token(client, "alice@prana.ai", "Password123", "Alice", phone="9876543210")
    bob_tok = _patient_token(client, "bob@prana.ai", "Password123", "Bob", phone="9876543211")
    # Verify both patients' emails so they can hold locks (test-only helper)
    if "alice@prana.ai" in pat.CREDENTIALS:
        pat.CREDENTIALS["alice@prana.ai"]["email_verified"] = 1
    if "bob@prana.ai" in pat.CREDENTIALS:
        pat.CREDENTIALS["bob@prana.ai"]["email_verified"] = 1

    # Alice locks a bed at H-KATRA-NSH (scope to her email)
    r = client.post("/api/sos/dispatch", json={
        "hospital_id": "H-KATRA-NSH",
        "patient": {"name": "Alice", "age": 45, "sex": "M", "email": "alice@prana.ai"},
        "triage": {"esi_level": 2, "category": "CARDIAC", "matched_symptoms": ["chest pain"],
                   "required_infrastructure": ["icu_bed", "cath_lab"]},
        "origin": {"lat": 32.991, "lon": 74.932},
        "eta_min": 9,
        "patient_email": "alice@prana.ai",
    })
    assert r.status_code == 201, r.text
    alice_lock = r.json()["lock_id"]

    # Bob locks a bed at H-JAMMU-GMC (scope to his email)
    r = client.post("/api/sos/dispatch", json={
        "hospital_id": "H-JAMMU-GMC",
        "patient": {"name": "Bob", "age": 30, "sex": "M", "email": "bob@prana.ai"},
        "triage": {"esi_level": 3, "category": "FEVER", "matched_symptoms": ["fever"],
                   "required_infrastructure": ["opd"]},
        "origin": {"lat": 32.7266, "lon": 74.8570},
        "eta_min": 20,
        "patient_email": "bob@prana.ai",
    })
    assert r.status_code == 201, r.text
    bob_lock = r.json()["lock_id"]

    # Alice releases only HER locks
    r = client.post("/api/locks/release-mine", headers=_auth(alice_tok))
    assert r.status_code == 200, r.text
    released = r.json()["released"]
    assert alice_lock in released
    assert bob_lock not in released  # Bob's lock untouched

    # Bob's lock still active: Bob can release HIS own lock
    r = client.post("/api/locks/release-mine", headers=_auth(bob_tok))
    assert r.status_code == 200, r.text
    assert bob_lock in r.json()["released"]
