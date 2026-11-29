"""Hospital registry: onboarding, verification workflow, tenant isolation, departments, services, staff."""

from __future__ import annotations

import pytest

from prana.core.rbac import Role

from .conftest import PASSWORD

REG = {
    "hospital": {
        "name": "Demo Community Health Centre Reasi", "registration_number": "JK/REG/2026/0042",
        "hospital_type": "COMMUNITY_HEALTH_CENTRE", "ownership": "PUBLIC", "address_line": "Main Road",
        "city": "Reasi", "pincode": "182311", "district_code": "JK-RSI", "location": {"lat": 33.08, "lon": 74.83},
        "phone": "+91 1991 245678", "emergency_phone": "+911991245600", "is_24x7": True,
    },
    "applicant": {"full_name": "Dr Meera Raina", "email": "Admin@CHC-Reasi.example.com", "phone": "9419000001",
                  "designation": "Block Medical Officer"},
    "declaration": True,
}


def test_registration_verification_and_applicant_invite(client, factory, sms):
    r = client.post("/api/v1/hospital-registrations", json=REG)
    assert r.status_code == 201, r.text
    hid = r.json()["hospital_id"]
    assert r.json()["code"].startswith("JK-RSI-")

    # Unverified hospitals are invisible publicly.
    assert client.get(f"/api/v1/hospitals/{hid}").status_code == 404
    assert client.get("/api/v1/hospitals").json()["total"] == 0

    # Duplicate registration number is rejected.
    dup = client.post("/api/v1/hospital-registrations", json=REG)
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "HOSPITAL_DUPLICATE"

    admin = factory.user(Role.PLATFORM_ADMIN)
    queue = client.get("/api/v1/admin/hospitals?status=PENDING", headers=admin.headers).json()
    assert [h["id"] for h in queue["items"]] == [hid]

    bad = client.post(f"/api/v1/admin/hospitals/{hid}/verification", headers=admin.headers,
                      json={"to_status": "SUSPENDED", "notes": "x"})
    assert bad.status_code == 409 and bad.json()["error"]["code"] == "INVALID_TRANSITION"
    no_reason = client.post(f"/api/v1/admin/hospitals/{hid}/verification", headers=admin.headers,
                            json={"to_status": "REJECTED"})
    assert no_reason.json()["error"]["code"] == "REASON_REQUIRED"

    ok = client.post(f"/api/v1/admin/hospitals/{hid}/verification", headers=admin.headers,
                     json={"to_status": "VERIFIED", "notes": "Registration certificate checked"})
    assert ok.status_code == 200, ok.text
    assert ok.json()["applicant_invited"] is True
    invite_token = ok.json()["invite_url"].split("token=")[1]
    assert sms.mail.sent and sms.mail.sent[-1][0] == "admin@chc-reasi.example.com"

    # Applicant sets a password and can now manage the hospital.
    assert client.post("/api/v1/auth/invite/accept", json={"token": invite_token, "password": PASSWORD}
                       ).status_code == 204
    login = client.post("/api/v1/auth/login", json={"email": "admin@chc-reasi.example.com", "password": PASSWORD})
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    mine = client.get("/api/v1/my/hospitals", headers=headers).json()["items"]
    assert mine[0]["id"] == hid and mine[0]["my_role"] == "HOSPITAL_ADMIN"

    public = client.get(f"/api/v1/hospitals/{hid}").json()
    assert public["verification_status"] == "VERIFIED"
    assert "registration_number" not in public  # admin-only field
    assert public["district"]["code"] == "JK-RSI"
    assert abs(public["location"]["lat"] - 33.08) < 1e-6


def test_registration_requires_declaration_and_valid_district(client):
    body = {**REG, "declaration": False}
    assert client.post("/api/v1/hospital-registrations", json=body).json()["error"]["code"] == "DECLARATION_REQUIRED"
    body = {**REG, "hospital": {**REG["hospital"], "district_code": "XX-NOPE"}}
    assert client.post("/api/v1/hospital-registrations", json=body).json()["error"]["code"] == "DISTRICT_UNKNOWN"
    body = {**REG, "hospital": {**REG["hospital"], "location": {"lat": 51.5, "lon": -0.1}}}
    assert client.post("/api/v1/hospital-registrations", json=body).status_code == 422


def test_only_platform_admin_can_verify(client, factory):
    h = factory.hospital(status="PENDING")
    hadmin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    patient = factory.patient()
    for actor in (hadmin, patient):
        r = client.post(f"/api/v1/admin/hospitals/{h.id}/verification", headers=actor.headers,
                        json={"to_status": "VERIFIED"})
        assert r.status_code == 403


def test_tenant_isolation_on_profile_and_staff(client, factory):
    a, b = factory.hospital(name="Alpha"), factory.hospital(name="Beta")
    admin_a = factory.user(Role.HOSPITAL_ADMIN, hospital=a)
    staff_a = factory.user(Role.HOSPITAL_STAFF, hospital=a)

    # Admin of A cannot touch B — and B's existence is not revealed (404).
    r = client.patch(f"/api/v1/hospitals/{b.id}", headers=admin_a.headers, json={"name": "Hijacked"})
    assert r.status_code == 404
    assert client.get(f"/api/v1/hospitals/{b.id}/staff", headers=admin_a.headers).status_code == 404
    # Staff of A cannot do admin-only things in A (403, same tenant).
    r = client.patch(f"/api/v1/hospitals/{a.id}", headers=staff_a.headers, json={"name": "Renamed"})
    assert r.status_code == 403
    # Admin of A can.
    r = client.patch(f"/api/v1/hospitals/{a.id}", headers=admin_a.headers,
                     json={"name": "Alpha District Hospital", "operating_hours": {"mon": [["08:00", "20:00"]]}})
    assert r.status_code == 200 and r.json()["name"] == "Alpha District Hospital"


def test_departments_and_services(client, factory):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    r = client.post(f"/api/v1/hospitals/{h.id}/departments", headers=admin.headers,
                    json={"specialty_code": "CARDIOLOGY", "name": "Cardiology"})
    assert r.status_code == 201, r.text
    bad = client.post(f"/api/v1/hospitals/{h.id}/departments", headers=admin.headers,
                      json={"specialty_code": "ASTROLOGY", "name": "Nope"})
    assert bad.json()["error"]["code"] == "SPECIALTY_UNKNOWN"
    dup = client.post(f"/api/v1/hospitals/{h.id}/departments", headers=admin.headers,
                      json={"specialty_code": "CARDIOLOGY", "name": "Cardiology"})
    assert dup.status_code == 409

    r = client.put(f"/api/v1/hospitals/{h.id}/services/BLOOD_BANK", headers=admin.headers,
                   json={"status": "LIMITED", "is_24x7": True, "notes": "O-negative short"})
    assert r.status_code == 200 and r.json()["status"] == "LIMITED"
    profile = client.get(f"/api/v1/hospitals/{h.id}").json()
    assert profile["services"][0]["service_code"] == "BLOOD_BANK"
    assert client.get(f"/api/v1/hospitals/{h.id}/departments").json()[0]["name"] == "Cardiology"


def test_staff_invite_and_last_admin_protection(client, factory):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    r = client.post(f"/api/v1/hospitals/{h.id}/staff", headers=admin.headers,
                    json={"email": "nurse@example.com", "full_name": "Nurse Jyoti", "role": "HOSPITAL_STAFF"})
    assert r.status_code == 201 and r.json()["status"] == "PENDING"
    staff = client.get(f"/api/v1/hospitals/{h.id}/staff", headers=admin.headers).json()
    assert {s["email"] for s in staff} == {admin.email, "nurse@example.com"}
    mine = next(s for s in staff if s["email"] == admin.email)
    assert client.delete(f"/api/v1/hospitals/{h.id}/staff/{mine['assignment_id']}",
                         headers=admin.headers).json()["error"]["code"] == "SELF_REMOVAL"
    nurse = next(s for s in staff if s["email"] == "nurse@example.com")
    assert client.delete(f"/api/v1/hospitals/{h.id}/staff/{nurse['assignment_id']}",
                         headers=admin.headers).status_code == 204


@pytest.mark.parametrize("path", ["/api/v1/admin/hospitals", "/api/v1/my/hospitals"])
def test_protected_endpoints_require_auth(client, path):
    assert client.get(path).status_code == 401


def test_catalogue_is_public(client):
    c = client.get("/api/v1/catalogue").json()
    assert len(c["districts"]) == 20 and any(r["code"] == "ICU_BED" for r in c["resource_types"])
