"""Prana AI — API test suite (in-process FastAPI TestClient; no server needed).

Covers: §7 smoke endpoints, staff auth (401s + token lifecycle), the emergency
dispatch/lock loop, and the clinic loop (book -> check-in -> encounter ->
bill -> pay -> patient record), plus cheap spec guards on the frontend file.

Run from the repo root:   python -m pytest tests/ -v
"""
import os
import sys
import time

import pytest
from fastapi.testclient import TestClient

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "backend"))

import main as app_module  # noqa: E402  (needs backend/ on sys.path)

FRONTEND = os.path.join(ROOT, "frontend", "index.html")


@pytest.fixture(scope="module")
def client():
    with TestClient(app_module.app) as c:   # context enter runs lifespan (clinic seed, sim)
        yield c


@pytest.fixture(scope="module")
def staff_token(client):
    r = client.post("/api/auth/login", json={"username": "staff", "password": "prana123"})
    assert r.status_code == 200, r.text
    return r.json()["token"]


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


# Unique per run so reruns never collide with seed data or a long-lived store.
PHONE = f"98{int(time.time() * 1000) % 10**8:08d}"
LAT, LON = 33.0852, 74.8305  # Katra


# ---------------------------------------------------------------- §7 smoke
def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["modules"]["triage"] in ("rules", "llm")


def test_hospitals(client):
    r = client.get("/api/hospitals")
    assert r.status_code == 200
    hs = r.json()
    assert len(hs) >= 5
    assert all({"hospital_id", "name", "beds_available"} & set(h) for h in hs)


def test_triage_red(client):
    r = client.post("/api/triage", json={"text": "severe chest pain, sweating, left arm pain"})
    assert r.status_code == 200
    body = r.json()
    assert 1 <= body["esi_level"] <= 2, body


def test_triage_green(client):
    r = client.post("/api/triage", json={"text": "mild cold and cough since two days"})
    assert r.status_code == 200
    assert r.json()["esi_level"] >= 4, r.json()


def test_route(client):
    r = client.post("/api/route", json={"lat": LAT, "lon": LON, "mode": "RED", "esi_level": 1})
    assert r.status_code == 200
    assert r.json()["recommendations"], r.json()


def test_sms_simulate(client):
    r = client.post("/api/sms/simulate", json={"packet": "HELP fever vomiting child"})
    assert r.status_code == 200
    assert r.json()["ack"].startswith("PRANA#")


# ---------------------------------------------------------------- staff auth
def test_login_rejects_bad_credentials(client):
    assert client.post("/api/auth/login",
                       json={"username": "staff", "password": "wrong"}).status_code == 401
    assert client.post("/api/auth/login",
                       json={"username": "ghost", "password": "prana123"}).status_code == 401


def test_staff_endpoints_require_token(client):
    for method, url in [("GET", "/api/locks"), ("POST", "/api/vision/crowd-count"),
                        ("POST", "/api/clinic/appointments/checkin")]:
        r = client.request(method, url, json={})
        assert r.status_code == 401, (method, url, r.status_code)


def test_token_lifecycle(client):
    tok = client.post("/api/auth/login",
                      json={"username": "staff", "password": "prana123"}).json()["token"]
    me = client.get("/api/auth/me", headers=_auth(tok))
    assert me.status_code == 200 and me.json()["username"] == "staff"
    tampered = tok[:-4] + ("aaaa" if tok[-4:] != "aaaa" else "bbbb")
    assert client.get("/api/auth/me", headers=_auth(tampered)).status_code == 401
    assert client.get("/api/locks", headers=_auth(tok)).status_code == 200


# ------------------------------------------------- emergency dispatch / lock
def test_dispatch_and_confirm(client, staff_token):
    hospital_id = client.get("/api/hospitals").json()[0]["hospital_id"]
    r = client.post("/api/sos/dispatch", json={
        "hospital_id": hospital_id,
        "patient": {"name": "QA Suite Patient", "age": 30, "sex": "M"},
        "triage": {"esi_level": 1, "category": "CARDIAC", "matched_symptoms": ["chest pain"]},
        "origin": {"lat": LAT, "lon": LON}})
    assert r.status_code == 201, r.text
    lock_id = r.json()["lock_id"]
    held = client.get("/api/locks", headers=_auth(staff_token)).json()
    assert any(l["lock_id"] == lock_id for l in held)
    assert client.post(f"/api/locks/{lock_id}/confirm",
                       headers=_auth(staff_token)).status_code == 200
    assert client.post(f"/api/locks/{lock_id}/confirm",
                       headers=_auth(staff_token)).status_code == 409  # no double-confirm


def test_opd_book(client):
    r = client.post("/api/opd/book", json={"lat": LAT, "lon": LON, "esi_level": 5})
    assert r.status_code == 200
    assert r.json()["token"].startswith("OPD-")


def test_triage_survives_unreachable_ollama(client, monkeypatch):
    """LLM tier (§9.2) must degrade to rules when the Ollama daemon is absent."""
    monkeypatch.setattr(app_module, "OLLAMA_URL", "http://127.0.0.1:9")  # nothing listens there
    monkeypatch.setattr(app_module, "_ollama_probe", {"done": False, "ok": False})
    r = client.post("/api/triage", json={"text": "severe chest pain and sweating"})
    assert r.status_code == 200
    body = r.json()
    assert body["method"] == "rules" and body["esi_level"] <= 2
    assert body["latency_ms"] < 5000  # bounded by the 2.5 s LLM budget, no hang


# ---------------------------------------------------------------- clinic loop
def test_clinic_full_loop(client, staff_token):
    day = client.get("/api/health").json()["time"][:10]  # UTC date is fine for booking
    book = client.post("/api/clinic/appointments", json={
        "name": "QA Loop Patient", "phone": PHONE, "age": 41, "sex": "F",
        "hospital_id": "H-KATRA-NSH", "department": "General Medicine",
        "date": day, "slot": "16:00", "reason": "bp review"})
    assert book.status_code == 200, book.text
    appt_id = book.json()["appointment"]["appt_id"]

    rec = client.get(f"/api/clinic/records/{PHONE}")
    assert rec.status_code == 200
    assert any(a["appt_id"] == appt_id for a in rec.json()["appointments"])

    assert client.post("/api/clinic/appointments/checkin", json={"appt_id": appt_id},
                       headers=_auth(staff_token)).status_code == 200
    # check-in twice must fail
    assert client.post("/api/clinic/appointments/checkin", json={"appt_id": appt_id},
                       headers=_auth(staff_token)).status_code == 422

    done = client.post("/api/clinic/visits/complete", json={
        "appt_id": appt_id, "diagnosis": "Acute pharyngitis",
        "notes": "QA encounter", "prescriptions": ["Paracetamol 650"],
        "follow_up_date": None}, headers=_auth(staff_token))
    assert done.status_code == 200, done.text
    bill = done.json()["bill"]
    assert bill["total_inr"] == 300 + 120  # consult + pharmacy (one prescription)
    assert bill["status"] == "UNPAID"

    bills = client.get("/api/clinic/bills", headers=_auth(staff_token)).json()
    assert any(b["bill_id"] == bill["bill_id"] for b in bills)

    paid = client.post(f"/api/clinic/bills/{bill['bill_id']}/pay",
                       json={"method": "upi"}, headers=_auth(staff_token))
    assert paid.status_code == 200 and paid.json()["status"] == "PAID"
    assert client.post(f"/api/clinic/bills/{bill['bill_id']}/pay", json={"method": "cash"},
                       headers=_auth(staff_token)).status_code == 422  # no double-pay

    rec = client.get(f"/api/clinic/records/{PHONE}").json()
    assert rec["bills"][0]["status"] == "PAID"


def test_clinic_booking_validation(client):
    day = client.get("/api/health").json()["time"][:10]
    bad = client.post("/api/clinic/appointments", json={
        "name": "X", "phone": PHONE, "hospital_id": "H-NOPE",
        "department": "General Medicine", "date": day, "slot": "16:00"})
    assert bad.status_code == 404  # unknown hospital


def test_clinic_reminders(client, staff_token):
    # the endpoint defaults to tomorrow in IST (UTC+5:30) — compute the same day here
    tomorrow = time.strftime("%Y-%m-%d", time.gmtime(time.time() + 86400 + 19800))
    r = client.post("/api/clinic/appointments", json={
        "name": "QA Reminder Patient", "phone": PHONE, "age": 33, "sex": "M",
        "hospital_id": "H-KATRA-NSH", "department": "Pulmonology",
        "date": tomorrow, "slot": "09:00", "reason": "cough review"})
    assert r.status_code == 200, r.text
    rem = client.get("/api/clinic/reminders", headers=_auth(staff_token))
    assert rem.status_code == 200
    row = next(x for x in rem.json() if x["appt_id"] == r.json()["appointment"]["appt_id"])
    assert row["phone"] == PHONE and "Pulmonology" in row["sms_text"] and row["chars"] > 40
    assert client.get("/api/clinic/reminders").status_code == 401  # staff-only


def test_clinic_availability_shape(client):
    day = client.get("/api/health").json()["time"][:10]
    r = client.get("/api/clinic/availability",
                   params={"hospital_id": "H-KATRA-NSH",
                           "department": "Cardiology", "date": day})
    assert r.status_code == 200
    free = r.json()["free"]
    assert free and all(0 <= v <= 4 for v in free.values())


# ---------------------------------------------------------------- spec guards
def test_frontend_keeps_safety_banner_and_single_file():
    html = open(FRONTEND, encoding="utf-8").read()
    assert "112 / 108" in html                      # R-09 prototype banner
    assert html.count("<style>") == 1               # R-10 single-file styling
