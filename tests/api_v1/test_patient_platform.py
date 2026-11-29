"""Patient platform: red flags, geographic discovery & matching, referrals, consent, notifications, expiry."""

from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import text

from prana.core.rbac import Role
from prana.core.security import utcnow
from prana.matching import rules
from prana.referrals import service as referrals

JAMMU = {"lat": 32.7266, "lon": 74.8570}


@pytest.mark.parametrize("text_in,flag", [
    ("Severe chest pain and sweating", "CHEST_PAIN"),
    ("papa ke seene me dard ho raha hai", "CHEST_PAIN"),
    ("सीने में दर्द", "CHEST_PAIN"),
    ("her face is drooping and arm weak", "STROKE_SIGNS"),
    ("he can't breathe", "BREATHING"),
    ("bike accident, head injury", "MAJOR_TRAUMA"),
    ("snake bite on leg", "POISONING"),
    ("I want to kill myself", "SUICIDE_RISK"),
])
def test_red_flags_detected(text_in, flag):
    assert flag in [f.code for f in rules.detect_red_flags(text_in)]


@pytest.mark.parametrize("text_in", ["mild cold and runny nose", "need a dialysis slot next week",
                                     "drink more जल (water)", ""])
def test_no_false_emergency_for_routine_text(text_in):
    assert rules.detect_red_flags(text_in) == []


def _setup_hospitals(client, factory):
    """Near: no cath/ICU tracking. Mid: ICU available + cardiologist confirmed. Far: ICU stale."""
    near = factory.hospital(name="Near PHC", lat=32.73, lon=74.86, htype="PRIMARY_HEALTH_CENTRE")
    mid = factory.hospital(name="Mid District Hospital", lat=32.80, lon=74.90)
    far = factory.hospital(name="Far Medical College", lat=33.00, lon=74.95, htype="MEDICAL_COLLEGE")
    unverified = factory.hospital(name="Unverified", lat=32.74, lon=74.86, status="PENDING")
    out_of_range = factory.hospital(name="Srinagar", district="JK-SGR", lat=34.08, lon=74.80)
    admins = {h.id: factory.user(Role.HOSPITAL_ADMIN, hospital=h) for h in (near, mid, far, unverified, out_of_range)}
    for h in (near, mid, far, unverified, out_of_range):
        client.put(f"/api/v1/hospitals/{h.id}/services/EMERGENCY_DEPARTMENT", headers=admins[h.id].headers,
                   json={"status": "AVAILABLE", "is_24x7": True})
    for h in (mid, far, unverified, out_of_range):
        client.put(f"/api/v1/hospitals/{h.id}/resources/ICU_BED", headers=admins[h.id].headers,
                   json={"total_capacity": 10, "occupied": 6})
    return near, mid, far, unverified, out_of_range, admins


def test_discovery_filters_ranks_and_explains(client, factory, db):
    near, mid, far, unverified, srinagar, admins = _setup_hospitals(client, factory)
    db.execute(text("UPDATE resource_inventory SET reported_at = now() - interval '3 hours' "
                    "WHERE hospital_id = :h"), {"h": far.id})
    db.commit()
    doc = client.post(f"/api/v1/hospitals/{mid.id}/doctors", headers=admins[mid.id].headers, json={
        "full_name": "Dr Heart", "registration_number": "JKMC-777", "specialty_code": "CARDIOLOGY"}).json()
    now = utcnow()
    shift = client.post(f"/api/v1/hospitals/{mid.id}/shifts", headers=admins[mid.id].headers, json={
        "doctor_id": doc["id"], "kind": "ON_DUTY", "starts_at": (now - timedelta(hours=1)).isoformat(),
        "ends_at": (now + timedelta(hours=6)).isoformat()}).json()
    client.post(f"/api/v1/hospitals/{mid.id}/shifts/{shift['id']}/confirm", headers=admins[mid.id].headers)

    r = client.post("/api/v1/discover", json={"location": JAMMU, "symptoms_text": "severe chest pain"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["emergency"]["call"] == ["112", "108"] and "CHEST_PAIN" in body["emergency"]["red_flags"]
    assert body["interpreted_need"]["code"] == "CARDIAC_EMERGENCY"
    names = [x["hospital"]["name"] for x in body["results"]]
    # Unverified and out-of-radius hospitals never appear; the nearest lacks ICU tracking => excluded.
    assert "Unverified" not in names and "Srinagar" not in names and "Near PHC" not in names
    assert names[0] == "Mid District Hospital"  # fresh ICU + confirmed cardiologist beats distance
    top, other = body["results"][0], body["results"][1]
    assert top["specialist_status"] == "CONFIRMED"
    assert other["resources"][0]["status"] == "STALE"
    assert any("may be out of date" in line for line in other["explanation"])
    assert set(top["factors"]) == {"capability", "availability", "travel", "specialist", "other"}
    assert body["method"]["clinical_review_status"] == "PENDING_CLINICAL_REVIEW"
    assert any(e["name"] == "Near PHC" and e["missing_resources"] == ["ICU_BED"] for e in body["excluded"])


def test_routine_need_has_no_emergency_block(client, factory):
    h = factory.hospital(lat=32.73, lon=74.86)
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    client.put(f"/api/v1/hospitals/{h.id}/services/OUTPATIENT", headers=admin.headers, json={"status": "AVAILABLE"})
    body = client.post("/api/v1/discover", json={"location": JAMMU, "need_code": "GENERAL_CONSULTATION"}).json()
    assert body["emergency"] is None and len(body["results"]) == 1
    assert client.post("/api/v1/discover", json={"location": JAMMU, "need_code": "NOPE"}).status_code == 422


def test_ruleset_is_public_and_versioned(client):
    rs = client.get("/api/v1/matching/ruleset").json()
    assert rs["emergency_numbers"]["ambulance"] == "108" and rs["red_flags"] and rs["needs"]


def _patient_with_sms(client, factory):
    p = factory.patient(phone="9797000001")
    client.post("/api/v1/patients/me/consents", headers=p.headers, json={"purpose": "SMS_NOTIFICATIONS"})
    return p


def test_referral_confirm_flow_with_notifications(client, factory, sms):
    h = factory.hospital()
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    patient = _patient_with_sms(client, factory)
    body = {"hospital_id": str(h.id), "need_code": "CARDIAC_EMERGENCY", "urgency": "EMERGENCY",
            "patient_note": "Father, 62, chest pain since 30 min"}
    assert client.post("/api/v1/referrals", headers=patient.headers, json=body
                       ).json()["error"]["code"] == "CONSENT_REQUIRED"
    r = client.post("/api/v1/referrals", headers=patient.headers, json=body | {"share_consent": True})
    assert r.status_code == 201, r.text
    ref = r.json()
    assert ref["status"] == "SUBMITTED" and ref["is_bed_reserved"] is False
    assert ref["required_resources"] == ["ICU_BED"] and ref["reference"].startswith("PR-")
    assert client.post("/api/v1/referrals", headers=patient.headers, json=body | {"share_consent": True}
                       ).json()["error"]["code"] == "REFERRAL_OPEN_EXISTS"

    # Staff were notified and can see the minimum necessary patient details.
    inbox = client.get("/api/v1/notifications", headers=staff.headers).json()
    assert inbox["unread"] == 1 and inbox["items"][0]["kind"] == "referral.received"
    incoming = client.get(f"/api/v1/hospitals/{h.id}/referrals", headers=staff.headers).json()["items"][0]
    assert incoming["patient"]["contact_phone"] == "+919797000001"

    assert client.post(f"/api/v1/hospitals/{h.id}/referrals/{ref['id']}/acknowledge",
                       headers=staff.headers).json()["status"] == "ACKNOWLEDGED"
    no_reason = client.post(f"/api/v1/hospitals/{h.id}/referrals/{ref['id']}/respond", headers=staff.headers,
                            json={"decision": "DECLINED"})
    assert no_reason.json()["error"]["code"] == "DECLINE_REASON_REQUIRED"
    done = client.post(f"/api/v1/hospitals/{h.id}/referrals/{ref['id']}/respond", headers=staff.headers,
                       json={"decision": "CONFIRMED", "note": "ER team informed"})
    assert done.json()["status"] == "CONFIRMED" and done.json()["is_bed_reserved"] is False
    # Patient sees the timeline and got an SMS (consented).
    mine = client.get(f"/api/v1/referrals/{ref['id']}", headers=patient.headers).json()
    assert [t["to"] for t in mine["timeline"]] == ["SUBMITTED", "ACKNOWLEDGED", "CONFIRMED"]
    assert "patient" not in mine
    assert any(to == "+919797000001" and "confirmed" in msg and "not a bed booking" in msg for to, msg, _ in sms.sent)
    # Terminal state is final.
    again = client.post(f"/api/v1/hospitals/{h.id}/referrals/{ref['id']}/respond", headers=staff.headers,
                        json={"decision": "DECLINED", "decline_reason": "NO_BED"})
    assert again.json()["error"]["code"] == "REFERRAL_STATE"


def test_referral_isolation(client, factory):
    a, b = factory.hospital(), factory.hospital()
    staff_b = factory.user(Role.HOSPITAL_STAFF, hospital=b)
    p1, p2 = factory.patient(phone="9797000011"), factory.patient(phone="9797000012")
    ref = client.post("/api/v1/referrals", headers=p1.headers,
                      json={"hospital_id": str(a.id), "share_consent": True}).json()
    assert client.get(f"/api/v1/referrals/{ref['id']}", headers=p2.headers).status_code == 404
    assert client.get(f"/api/v1/referrals/{ref['id']}", headers=staff_b.headers).status_code == 404
    assert client.post(f"/api/v1/hospitals/{a.id}/referrals/{ref['id']}/acknowledge",
                       headers=staff_b.headers).status_code == 404
    # Staff cannot create referrals; unverified hospitals cannot receive them.
    assert client.post("/api/v1/referrals", headers=staff_b.headers,
                       json={"hospital_id": str(a.id), "share_consent": True}).status_code == 403
    pending = factory.hospital(status="PENDING")
    assert client.post("/api/v1/referrals", headers=p2.headers,
                       json={"hospital_id": str(pending.id), "share_consent": True}).status_code == 404


def test_referral_expiry_and_consent_withdrawal(client, factory, db):
    a, b = factory.hospital(), factory.hospital()
    p = factory.patient(phone="9797000021")
    r1 = client.post("/api/v1/referrals", headers=p.headers, json={"hospital_id": str(a.id), "share_consent": True}).json()
    r2 = client.post("/api/v1/referrals", headers=p.headers, json={"hospital_id": str(b.id), "share_consent": True}).json()
    db.execute(text("UPDATE referral_requests SET expires_at = now() - interval '1 minute' WHERE id = :i"),
               {"i": r1["id"]})
    db.commit()
    assert referrals.expire_overdue(db) == 1
    assert client.get(f"/api/v1/referrals/{r1['id']}", headers=p.headers).json()["status"] == "EXPIRED"
    # Withdrawing consent for hospital B cancels the open request to B.
    consent = next(c for c in client.get("/api/v1/patients/me/consents", headers=p.headers).json()
                   if c["purpose"] == "SHARE_WITH_HOSPITAL" and c["recipient_hospital_id"] == str(b.id))
    assert client.delete(f"/api/v1/patients/me/consents/{consent['id']}", headers=p.headers).status_code == 204
    assert client.get(f"/api/v1/referrals/{r2['id']}", headers=p.headers).json()["status"] == "CANCELLED"
    tos = next(c for c in client.get("/api/v1/patients/me/consents", headers=p.headers).json()
               if c["purpose"] == "TERMS_OF_SERVICE")
    assert client.delete(f"/api/v1/patients/me/consents/{tos['id']}", headers=p.headers
                         ).json()["error"]["code"] == "CONSENT_REQUIRED_FOR_SERVICE"


def test_patient_profile_minimal_and_optional(client, factory):
    p = factory.patient(phone="9797000031", name="Ravi Kumar")
    me = client.get("/api/v1/patients/me", headers=p.headers).json()
    assert me["full_name"] == "Ravi Kumar" and me["year_of_birth"] is None and me["gender"] is None
    r = client.patch("/api/v1/patients/me", headers=p.headers,
                     json={"year_of_birth": 1980, "gender": "MALE", "home_district_code": "JK-UDH"})
    assert r.status_code == 200 and r.json()["year_of_birth"] == 1980
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=factory.hospital())
    assert client.get("/api/v1/patients/me", headers=staff.headers).status_code == 403
