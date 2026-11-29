"""Doctor registry, multi-hospital linking, shift overlap, scheduled vs confirmed, public privacy."""

from __future__ import annotations

from datetime import timedelta

from prana.core.rbac import Role
from prana.core.security import utcnow

DOC = {"full_name": "Dr Aarav Koul", "registration_number": "jkmc-12345", "specialty_code": "CARDIOLOGY",
       "qualification": "MBBS, MD, DM (Cardiology)", "phone": "+919419000111"}


def _iso(dt):
    return dt.isoformat()


def test_add_link_and_duplicate(client, factory):
    a, b = factory.hospital(), factory.hospital()
    admin_a = factory.user(Role.HOSPITAL_ADMIN, hospital=a)
    admin_b = factory.user(Role.HOSPITAL_ADMIN, hospital=b)
    r = client.post(f"/api/v1/hospitals/{a.id}/doctors", headers=admin_a.headers, json=DOC)
    assert r.status_code == 201 and r.json()["created"] is True
    doc_id = r.json()["id"]
    assert client.post(f"/api/v1/hospitals/{a.id}/doctors", headers=admin_a.headers, json=DOC
                       ).json()["error"]["code"] == "DOCTOR_EXISTS"
    # Same registration at another hospital links the same professional instead of duplicating.
    r = client.post(f"/api/v1/hospitals/{b.id}/doctors", headers=admin_b.headers, json=DOC)
    assert r.status_code == 201 and r.json()["created"] is False and r.json()["id"] == doc_id
    # Hospital B cannot rename a doctor registered by A.
    r = client.patch(f"/api/v1/hospitals/{b.id}/doctors/{doc_id}", headers=admin_b.headers,
                     json={"full_name": "Someone Else"})
    assert r.json()["error"]["code"] == "DOCTOR_PROFILE_OWNED_ELSEWHERE"
    # ...but can set its own designation.
    assert client.patch(f"/api/v1/hospitals/{b.id}/doctors/{doc_id}", headers=admin_b.headers,
                        json={"designation": "Visiting consultant"}).status_code == 200


def test_staff_cannot_manage_doctors_but_can_confirm_shifts(client, factory):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    assert client.post(f"/api/v1/hospitals/{h.id}/doctors", headers=staff.headers, json=DOC).status_code == 403
    doc_id = client.post(f"/api/v1/hospitals/{h.id}/doctors", headers=admin.headers, json=DOC).json()["id"]
    now = utcnow()
    shift = client.post(f"/api/v1/hospitals/{h.id}/shifts", headers=admin.headers, json={
        "doctor_id": doc_id, "kind": "ON_DUTY", "starts_at": _iso(now - timedelta(hours=1)),
        "ends_at": _iso(now + timedelta(hours=7))})
    assert shift.status_code == 201 and shift.json()["status"] == "SCHEDULED"

    # Public roster: scheduled but NOT confirmed; no contact details exposed.
    public = client.get(f"/api/v1/hospitals/{h.id}/doctors").json()["items"][0]
    assert public["availability"] == {**public["availability"], "status": "ON_DUTY", "confirmed": False}
    assert "phone" not in public and "registration_number" not in public

    c = client.post(f"/api/v1/hospitals/{h.id}/shifts/{shift.json()['id']}/confirm", headers=staff.headers)
    assert c.status_code == 200 and c.json()["status"] == "CONFIRMED" and c.json()["confirmed_at"]
    public = client.get(f"/api/v1/hospitals/{h.id}/doctors").json()["items"][0]
    assert public["availability"]["confirmed"] is True
    staff_view = client.get(f"/api/v1/hospitals/{h.id}/doctors", headers=staff.headers).json()["items"][0]
    assert staff_view["phone"] == "+919419000111"


def test_shift_validation_and_overlap(client, factory):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    doc_id = client.post(f"/api/v1/hospitals/{h.id}/doctors", headers=admin.headers, json=DOC).json()["id"]
    t0 = utcnow() + timedelta(days=1)
    base = {"doctor_id": doc_id, "kind": "ON_CALL"}
    ok = client.post(f"/api/v1/hospitals/{h.id}/shifts", headers=admin.headers,
                     json=base | {"starts_at": _iso(t0), "ends_at": _iso(t0 + timedelta(hours=8))})
    assert ok.status_code == 201
    clash = client.post(f"/api/v1/hospitals/{h.id}/shifts", headers=admin.headers,
                        json=base | {"starts_at": _iso(t0 + timedelta(hours=7)), "ends_at": _iso(t0 + timedelta(hours=9))})
    assert clash.json()["error"]["code"] == "SHIFT_OVERLAP"
    back = client.post(f"/api/v1/hospitals/{h.id}/shifts", headers=admin.headers,
                       json=base | {"starts_at": _iso(t0), "ends_at": _iso(t0 - timedelta(hours=1))})
    assert back.json()["error"]["code"] == "SHIFT_WINDOW_INVALID"
    naive = client.post(f"/api/v1/hospitals/{h.id}/shifts", headers=admin.headers,
                        json=base | {"starts_at": "2026-12-01T08:00:00", "ends_at": "2026-12-01T16:00:00"})
    assert naive.status_code == 422
    # Cancelling frees the window.
    client.post(f"/api/v1/hospitals/{h.id}/shifts/{ok.json()['id']}/cancel", headers=admin.headers, json={})
    again = client.post(f"/api/v1/hospitals/{h.id}/shifts", headers=admin.headers,
                        json=base | {"starts_at": _iso(t0 + timedelta(hours=7)), "ends_at": _iso(t0 + timedelta(hours=9))})
    assert again.status_code == 201


def test_leave_overrides_duty_and_cross_tenant_shift_blocked(client, factory):
    a, b = factory.hospital(), factory.hospital()
    admin_a = factory.user(Role.HOSPITAL_ADMIN, hospital=a)
    admin_b = factory.user(Role.HOSPITAL_ADMIN, hospital=b)
    doc_id = client.post(f"/api/v1/hospitals/{a.id}/doctors", headers=admin_a.headers, json=DOC).json()["id"]
    now = utcnow()
    # Hospital B cannot schedule a doctor that is not linked to B.
    r = client.post(f"/api/v1/hospitals/{b.id}/shifts", headers=admin_b.headers, json={
        "doctor_id": doc_id, "kind": "ON_DUTY", "starts_at": _iso(now), "ends_at": _iso(now + timedelta(hours=2))})
    assert r.status_code == 404
    client.post(f"/api/v1/hospitals/{a.id}/shifts", headers=admin_a.headers, json={
        "doctor_id": doc_id, "kind": "LEAVE", "starts_at": _iso(now - timedelta(hours=1)),
        "ends_at": _iso(now + timedelta(hours=3))})
    roster = client.get(f"/api/v1/hospitals/{a.id}/doctors", headers=admin_a.headers).json()["items"]
    assert roster[0]["availability"]["status"] == "LEAVE"


def test_removing_doctor_cancels_future_shifts(client, factory):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    doc_id = client.post(f"/api/v1/hospitals/{h.id}/doctors", headers=admin.headers, json=DOC).json()["id"]
    t0 = utcnow() + timedelta(days=2)
    s = client.post(f"/api/v1/hospitals/{h.id}/shifts", headers=admin.headers, json={
        "doctor_id": doc_id, "kind": "ON_DUTY", "starts_at": _iso(t0), "ends_at": _iso(t0 + timedelta(hours=8))})
    assert client.delete(f"/api/v1/hospitals/{h.id}/doctors/{doc_id}", headers=admin.headers).status_code == 204
    shifts = client.get(f"/api/v1/hospitals/{h.id}/shifts", headers=admin.headers,
                        params={"start": _iso(t0 - timedelta(hours=1)), "end": _iso(t0 + timedelta(days=1))}
                        ).json()["items"]
    assert [x["status"] for x in shifts if x["id"] == s.json()["id"]] == ["CANCELLED"]
    assert client.get(f"/api/v1/hospitals/{h.id}/doctors").json()["items"] == []


def test_platform_verifies_doctor(client, factory):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    ops = factory.user(Role.PLATFORM_ADMIN)
    doc_id = client.post(f"/api/v1/hospitals/{h.id}/doctors", headers=admin.headers, json=DOC).json()["id"]
    assert client.post(f"/api/v1/admin/doctors/{doc_id}/verification", headers=admin.headers,
                       json={"status": "VERIFIED"}).status_code == 403
    r = client.post(f"/api/v1/admin/doctors/{doc_id}/verification", headers=ops.headers,
                    json={"status": "VERIFIED", "notes": "Checked council register"})
    assert r.json()["verification_status"] == "VERIFIED"
