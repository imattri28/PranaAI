"""OPD appointments (hospital-confirmed visits with tokens) and family contacts."""

from __future__ import annotations

import uuid
from datetime import timedelta

from prana.appointments.service import today_ist
from prana.core.rbac import Role


def _setup(client, factory):
    h = factory.hospital(name="OPD Hospital")
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    dept = client.post(f"/api/v1/hospitals/{h.id}/departments", headers=admin.headers,
                       json={"name": "Medicine OPD", "specialty_code": "GENERAL_MEDICINE"})
    assert dept.status_code == 201, dept.text
    return h, admin, staff, dept.json()["id"]


def _book(client, patient, h, dept=None, days=1, **extra):
    body = {"hospital_id": str(h.id), "visit_date": (today_ist() + timedelta(days=days)).isoformat(),
            "session": "MORNING", "reason": "follow-up for blood pressure", "share_consent": True, **extra}
    if dept:
        body["department_id"] = dept
    return client.post("/api/v1/appointments", headers=patient.headers, json=body)


def test_request_confirm_with_tokens_and_day_list(client, factory):
    h, admin, staff, dept = _setup(client, factory)
    p1, p2, p3 = factory.patient(), factory.patient(), factory.patient()
    a1 = _book(client, p1, h, dept)
    assert a1.status_code == 201, a1.text
    assert a1.json()["status"] == "REQUESTED" and a1.json()["token_number"] is None
    a2 = _book(client, p2, h, dept).json()
    a3 = _book(client, p3, h).json()  # general OPD: separate token series

    url = f"/api/v1/hospitals/{h.id}/appointments"
    r = client.post(f"{url}/{a1.json()['id']}/respond", headers=staff.headers, json={"decision": "CONFIRMED", "time": "10:30"})
    assert r.status_code == 200 and r.json()["token_number"] == 1 and r.json()["scheduled_time"] == "10:30"
    assert client.post(f"{url}/{a2['id']}/respond", headers=staff.headers, json={"decision": "CONFIRMED"}).json()["token_number"] == 2
    assert client.post(f"{url}/{a3['id']}/respond", headers=staff.headers, json={"decision": "CONFIRMED"}).json()["token_number"] == 1

    day = client.get(url, headers=staff.headers, params={"day": (today_ist() + timedelta(days=1)).isoformat()}).json()["items"]
    assert len(day) == 3 and day[0]["patient"]["phone_verified"] is True
    notes = client.get("/api/v1/notifications", headers=p1.headers).json()["items"]
    assert any("Token 1" in n["body"] and "10:30" in n["body"] for n in notes)

    # Lifecycle: check-in → complete; no-show only from confirmed; wrong moves refused.
    assert client.post(f"{url}/{a1.json()['id']}/status", headers=staff.headers, json={"status": "COMPLETED"}).status_code == 409
    assert client.post(f"{url}/{a1.json()['id']}/status", headers=staff.headers, json={"status": "CHECKED_IN"}).status_code == 200
    assert client.post(f"{url}/{a1.json()['id']}/status", headers=staff.headers, json={"status": "COMPLETED"}).json()["status"] == "COMPLETED"
    assert client.post(f"{url}/{a2['id']}/status", headers=staff.headers, json={"status": "NO_SHOW"}).json()["status"] == "NO_SHOW"


def test_decline_needs_a_note_and_patient_can_cancel(client, factory):
    h, admin, staff, dept = _setup(client, factory)
    p = factory.patient()
    a = _book(client, p, h, dept).json()
    url = f"/api/v1/hospitals/{h.id}/appointments/{a['id']}/respond"
    assert client.post(url, headers=admin.headers, json={"decision": "DECLINED"}).json()["error"]["code"] == "NOTE_REQUIRED"
    b = _book(client, p, h, dept, days=2).json()
    assert client.post(f"/api/v1/appointments/{b['id']}/cancel", headers=p.headers).json()["status"] == "CANCELLED"
    assert client.post(f"/api/v1/appointments/{b['id']}/cancel", headers=p.headers).status_code == 409
    r = client.post(url, headers=admin.headers, json={"decision": "DECLINED", "note": "OPD closed that day, try Monday"})
    assert r.json()["status"] == "DECLINED"
    mine = client.get("/api/v1/appointments/mine", headers=p.headers).json()["items"]
    assert {x["status"] for x in mine} == {"DECLINED", "CANCELLED"}


def test_validation_duplicates_idempotency_and_tenancy(client, factory):
    h, admin, staff, dept = _setup(client, factory)
    p = factory.patient()
    assert _book(client, p, h, dept, days=-1).json()["error"]["code"] == "DATE_OUT_OF_RANGE"
    assert _book(client, p, h, dept, days=31).json()["error"]["code"] == "DATE_OUT_OF_RANGE"
    assert _book(client, p, h, dept, share_consent=False).json()["error"]["code"] == "CONSENT_REQUIRED"
    other = factory.hospital(name="Other")
    other_admin = factory.user(Role.HOSPITAL_ADMIN, hospital=other)
    d2 = client.post(f"/api/v1/hospitals/{other.id}/departments", headers=other_admin.headers,
                     json={"name": "Ortho", "specialty_code": "ORTHOPAEDICS"}).json()["id"]
    assert _book(client, p, h, d2).json()["error"]["code"] == "DEPARTMENT_INVALID"
    key = uuid.uuid4().hex
    first = _book(client, p, h, dept, client_request_id=key).json()
    assert _book(client, p, h, dept, client_request_id=key).json()["id"] == first["id"]
    assert _book(client, p, h, dept).json()["error"]["code"] == "APPOINTMENT_EXISTS"
    # Another hospital's staff cannot see or act on it.
    assert client.get(f"/api/v1/hospitals/{h.id}/appointments", headers=other_admin.headers).status_code in (403, 404)
    r = client.post(f"/api/v1/hospitals/{other.id}/appointments/{first['id']}/respond", headers=other_admin.headers,
                    json={"decision": "CONFIRMED"})
    assert r.status_code == 404
    # Patients cannot use hospital endpoints.
    assert client.get(f"/api/v1/hospitals/{h.id}/appointments", headers=p.headers).status_code in (403, 404)


def test_family_contacts_and_notification_on_urgent_requests(client, factory, sms):
    p = factory.patient()
    url = "/api/v1/patients/me/family"
    assert client.post(url, headers=p.headers, json={"name": "Brother", "phone": "9811100001", "relation": "brother"}).status_code == 201
    assert client.post(url, headers=p.headers, json={"name": "Dup", "phone": "9811100001"}).json()["error"]["code"] == "FAMILY_EXISTS"
    client.post(url, headers=p.headers, json={"name": "Mother", "phone": "9811100002"})
    client.post(url, headers=p.headers, json={"name": "Wife", "phone": "9811100003"})
    assert client.post(url, headers=p.headers, json={"name": "Fourth", "phone": "9811100004"}).json()["error"]["code"] == "FAMILY_LIMIT"
    listed = client.get(url, headers=p.headers).json()
    assert len(listed["items"]) == 3 and listed["max"] == 3

    h = factory.hospital(name="Family Notify Hospital")
    factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    before = len(sms.sent)
    key = uuid.uuid4().hex
    body = {"hospital_id": str(h.id), "urgency": "EMERGENCY", "share_consent": True, "notify_family": True,
            "client_request_id": key}
    r = client.post("/api/v1/referrals", headers=p.headers, json=body)
    assert r.status_code == 201, r.text
    assert r.json()["family_notified"] == {"attempted": 3, "sent": 3, "delivery": "sms"}
    texts = [m for to, m, _ in sms.sent[before:] if to in ("+919811100001", "+919811100002", "+919811100003")]
    assert len(texts) == 3 and "Family Notify Hospital" in texts[0] and r.json()["reference"] in texts[0]
    # An idempotent retry does not text the family again.
    again = client.post("/api/v1/referrals", headers=p.headers, json=body)
    assert "family_notified" not in again.json() and len(sms.sent) == before + 3
    # Routine requests never notify.
    h2 = factory.hospital(name="Routine Hospital")
    r2 = client.post("/api/v1/referrals", headers=p.headers, json={**body, "hospital_id": str(h2.id), "urgency": "ROUTINE",
                                                                    "client_request_id": uuid.uuid4().hex})
    assert "family_notified" not in r2.json()
    cid = listed["items"][0]["id"]
    assert client.delete(f"{url}/{cid}", headers=p.headers).status_code == 204
    other = factory.patient()
    assert client.delete(f"{url}/{listed['items'][1]['id']}", headers=other.headers).status_code == 404


def test_patient_records_list_symptom_checks(client, factory):
    from prana.triage import engines

    engines.set_engine_for_tests(engines.RulesEngine())
    try:
        p = factory.patient()
        client.post("/api/v1/triage/assessments", headers=p.headers, json={"symptoms_text": "fever and cough"})
        client.post("/api/v1/triage/assessments", headers=p.headers, json={"symptoms_text": "knee pain after a fall"})
        items = client.get("/api/v1/triage/assessments", headers=p.headers).json()["items"]
        assert [i["reported"]["symptoms_text"] for i in items] == ["knee pain after a fall", "fever and cough"]
        assert client.get("/api/v1/triage/assessments", headers=factory.patient().headers).json()["items"] == []
    finally:
        engines.set_engine_for_tests(None)
