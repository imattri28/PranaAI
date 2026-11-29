"""Integration gateway: API keys & scopes, canonical ingestion, idempotency, CSV import, SSE filtering, outbox."""

from __future__ import annotations

import asyncio
import uuid
from datetime import timedelta

from sqlalchemy import text

from prana.core.events import dispatch_pending, local_bus
from prana.core.rbac import Grant, Principal, Role
from prana.core.security import utcnow
from prana.realtime.router import allowed


def _key(client, admin, hid, scopes=("resources:write", "resources:read")):
    r = client.post(f"/api/v1/hospitals/{hid}/integrations", headers=admin.headers,
                    json={"name": "HMIS bridge", "vendor": "Demo HMIS", "scopes": list(scopes)})
    assert r.status_code == 201, r.text
    return r.json()


def _event(eid="evt-1", **kw):
    return {"event_id": eid, "resource_type": "ICU_BED", "total_capacity": 20, "occupied": 15, "reserved": 0,
            "out_of_service": 0, "source": "HOSPITAL_HMIS", "updated_at": utcnow().isoformat()} | kw


def test_key_lifecycle_scopes_and_health(client, factory, db):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    assert client.post(f"/api/v1/hospitals/{h.id}/integrations", headers=staff.headers,
                       json={"name": "Staff key", "scopes": ["resources:write"]}).status_code == 403
    k = _key(client, admin, h.id)
    assert k["api_key"].startswith("prk_")
    # Only the hash is stored.
    stored = db.execute(text("SELECT key_hash FROM integration_clients")).scalar_one()
    assert k["api_key"] not in stored and len(stored) == 64
    hdr = {"X-Api-Key": k["api_key"]}
    me = client.get("/api/v1/integrations/me", headers=hdr).json()
    assert me["hospital_id"] == str(h.id)
    listing = client.get(f"/api/v1/hospitals/{h.id}/integrations", headers=admin.headers).json()["items"]
    assert listing[0]["health"] == "NEVER_CONNECTED" and "api_key" not in listing[0]

    r = client.post("/api/v1/integrations/resource-events", headers=hdr, json={"events": [_event()]})
    assert r.status_code == 200 and r.json()["summary"]["APPLIED"] == 1
    listing = client.get(f"/api/v1/hospitals/{h.id}/integrations", headers=admin.headers).json()["items"]
    assert listing[0]["health"] == "HEALTHY" and listing[0]["events_24h"] == {"APPLIED": 1}

    # Missing scope.
    assert client.put("/api/v1/integrations/services", headers=hdr,
                      json=[{"service_code": "BLOOD_BANK", "status": "AVAILABLE"}]
                      ).json()["error"]["code"] == "SCOPE_MISSING"
    # Rotation invalidates the old key; revocation kills the new one.
    new = client.post(f"/api/v1/hospitals/{h.id}/integrations/{k['id']}/rotate", headers=admin.headers).json()
    assert client.get("/api/v1/integrations/me", headers=hdr).status_code == 401
    new_hdr = {"Authorization": f"Bearer {new['api_key']}"}
    assert client.get("/api/v1/integrations/me", headers=new_hdr).status_code == 200
    client.post(f"/api/v1/hospitals/{h.id}/integrations/{k['id']}/revoke", headers=admin.headers)
    r = client.get("/api/v1/integrations/me", headers=new_hdr)
    assert r.status_code == 401 and r.json()["error"]["code"] == "API_KEY_REVOKED"


def test_bad_keys_rejected(client):
    for hdr in ({"X-Api-Key": "nope"}, {"X-Api-Key": "prk_aaaaaaaaaaaa_forged"}, {}):
        assert client.post("/api/v1/integrations/resource-events", headers=hdr,
                           json={"events": [_event()]}).status_code == 401


def test_key_cannot_write_other_hospital(client, factory):
    a, b = factory.hospital(), factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=a)
    hdr = {"X-Api-Key": _key(client, admin, a.id)["api_key"]}
    r = client.post("/api/v1/integrations/resource-events", headers=hdr,
                    json={"events": [_event(hospital_id=str(b.id))]})
    assert r.status_code == 422 and r.json()["error"]["code"] == "HOSPITAL_MISMATCH"
    # And a key can never be used on the user-facing tenant endpoints.
    assert client.put(f"/api/v1/hospitals/{a.id}/resources/ICU_BED", headers={"Authorization": f"Bearer {hdr['X-Api-Key']}"},
                      json={"total_capacity": 1, "occupied": 0}).status_code == 401


def test_batch_with_partial_rejection_and_dedupe(client, factory):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    hdr = {"X-Api-Key": _key(client, admin, h.id)["api_key"]}
    events = [_event("a"), _event("b", resource_type="VENTILATOR", total_capacity=4, occupied=9),
              _event("c", resource_type="GENERAL_BED", total_capacity=50, occupied=10, available=40),
              _event("d", resource_type="CT_SCAN", total_capacity=1, occupied=0, available=5),
              _event("a")]
    r = client.post("/api/v1/integrations/resource-events", headers=hdr, json={"events": events})
    body = r.json()
    assert r.status_code == 200
    assert [x["result"] for x in body["results"]] == ["APPLIED", "REJECTED", "APPLIED", "REJECTED", "DUPLICATE"]
    assert body["results"][1]["error"]["code"] == "RESOURCE_CONSTRAINT"
    assert "available" in body["results"][3]["error"]["details"]["fields"]
    # Rejections appear in the sync log for the hospital.
    ev = client.get(f"/api/v1/hospitals/{h.id}/resource-events?status=REJECTED", headers=admin.headers).json()
    assert ev["total"] == 2
    health = client.get(f"/api/v1/hospitals/{h.id}/integrations", headers=admin.headers).json()["items"][0]
    assert health["last_error"].startswith("RESOURCE_CONSTRAINT")


def test_idempotency_key_replays_response(client, factory):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    hdr = {"X-Api-Key": _key(client, admin, h.id)["api_key"], "Idempotency-Key": "batch-42"}
    payload = {"events": [_event("x1")]}
    first = client.post("/api/v1/integrations/resource-events", headers=hdr, json=payload)
    again = client.post("/api/v1/integrations/resource-events", headers=hdr, json=payload)
    assert again.headers.get("Idempotent-Replayed") == "true" and again.json() == first.json()
    other = client.post("/api/v1/integrations/resource-events", headers=hdr, json={"events": [_event("x2")]})
    assert other.status_code == 409 and other.json()["error"]["code"] == "IDEMPOTENCY_MISMATCH"


def test_naive_or_future_timestamps_rejected(client, factory):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    hdr = {"X-Api-Key": _key(client, admin, h.id)["api_key"]}
    assert client.post("/api/v1/integrations/resource-events", headers=hdr,
                       json={"events": [_event(updated_at="2026-11-28T10:00:00")]}).status_code == 422
    r = client.post("/api/v1/integrations/resource-events", headers=hdr,
                    json={"events": [_event(updated_at=(utcnow() + timedelta(hours=2)).isoformat())]})
    assert r.status_code == 422 and r.json()["results"][0]["error"]["code"] == "TIMESTAMP_IN_FUTURE"


# ------------------------------------------------------------------ CSV
def _upload(client, actor, hid, kind, content: str, name="data.csv"):
    return client.post(f"/api/v1/hospitals/{hid}/imports", headers=actor.headers, data={"kind": kind},
                       files={"file": (name, content.encode(), "text/csv")})


def test_csv_resources_preview_then_commit(client, factory):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    csv = ("﻿resource_code,total_capacity,occupied,reserved,out_of_service\n"
           "ICU_BED,10,6,1,0\nventilator,4,2,,1\nGENERAL_BED,5,9,0,0\nWARP_CORE,1,0,0,0\nCT_SCAN,x,0,0,0\n")
    p = _upload(client, admin, h.id, "RESOURCES", csv)
    assert p.status_code == 201, p.text
    b = p.json()
    assert b["status"] == "PREVIEWED" and b["row_count"] == 5 and b["error_count"] == 3
    assert {e["line"] for e in b["errors"]} == {4, 5, 6}
    # Nothing is applied before commit.
    assert client.get(f"/api/v1/hospitals/{h.id}/resources", headers=admin.headers).json()["items"] == []
    refused = client.post(f"/api/v1/hospitals/{h.id}/imports/{b['id']}/commit", headers=admin.headers, json={})
    assert refused.json()["error"]["code"] == "IMPORT_HAS_ERRORS"
    done = client.post(f"/api/v1/hospitals/{h.id}/imports/{b['id']}/commit", headers=admin.headers,
                       json={"skip_invalid": True})
    assert done.status_code == 200 and done.json()["result"] == {"applied": 2, "skipped_invalid": 3}
    items = {i["resource_code"]: i for i in
             client.get(f"/api/v1/hospitals/{h.id}/resources", headers=admin.headers).json()["items"]}
    assert items["ICU_BED"]["available"] == 3 and items["VENTILATOR"]["source"] == "CSV"
    again = client.post(f"/api/v1/hospitals/{h.id}/imports/{b['id']}/commit", headers=admin.headers, json={})
    assert again.json()["error"]["code"] == "IMPORT_NOT_PENDING"


def test_csv_doctors_and_schedules_roundtrip(client, factory):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    docs = ("full_name,registration_number,specialty_code,qualification\n"
            "Dr Iqra Shah,JKMC-1001,PAEDIATRICS,MBBS MD\nDr Vikram Singh,JKMC-1002,ORTHOPAEDICS,MBBS MS\n")
    b = _upload(client, admin, h.id, "DOCTORS", docs).json()
    assert b["error_count"] == 0
    client.post(f"/api/v1/hospitals/{h.id}/imports/{b['id']}/commit", headers=admin.headers, json={})
    assert len(client.get(f"/api/v1/hospitals/{h.id}/doctors", headers=admin.headers).json()["items"]) == 2
    t0 = (utcnow() + timedelta(days=1)).replace(microsecond=0)
    sched = ("registration_number,kind,starts_at,ends_at\n"
             f"JKMC-1001,ON_DUTY,{t0.isoformat()},{(t0 + timedelta(hours=8)).isoformat()}\n"
             f"JKMC-9999,ON_DUTY,{t0.isoformat()},{(t0 + timedelta(hours=8)).isoformat()}\n")
    b = _upload(client, admin, h.id, "SCHEDULES", sched).json()
    r = client.post(f"/api/v1/hospitals/{h.id}/imports/{b['id']}/commit", headers=admin.headers, json={})
    # Unknown doctor => whole import rolled back (all-or-nothing).
    assert r.status_code == 422 and r.json()["error"]["code"] == "IMPORT_FAILED"
    shifts = client.get(f"/api/v1/hospitals/{h.id}/shifts", headers=admin.headers).json()["items"]
    assert shifts == []
    assert client.get(f"/api/v1/hospitals/{h.id}/imports/{b['id']}", headers=admin.headers).json()["status"] == "FAILED"


def test_csv_rejects_bad_files(client, factory):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    assert _upload(client, admin, h.id, "RESOURCES", "a,b\n1,2\n").json()["error"]["code"] == "CSV_COLUMNS_MISSING"
    assert _upload(client, admin, h.id, "RESOURCES", "x", name="evil.exe").json()["error"]["code"] == "FILE_NOT_CSV"
    r = client.post(f"/api/v1/hospitals/{h.id}/imports", headers=admin.headers, data={"kind": "RESOURCES"},
                    files={"file": ("d.csv", b"\xff\xfe\x00bad", "text/csv")})
    assert r.json()["error"]["code"] == "FILE_ENCODING"
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    assert _upload(client, staff, h.id, "RESOURCES", "resource_code\n").status_code == 403
    assert client.get("/api/v1/imports/templates/RESOURCES").text.startswith("resource_code,")


# ------------------------------------------------------------------ realtime
def test_sse_scope_filter():
    h1, h2, d1 = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    msg = {"topic": "resource.updated", "hospital_id": str(h1), "district_id": str(d1), "user_id": None}
    staff1 = Principal(user_id=uuid.uuid4(), grants=[Grant(Role.HOSPITAL_STAFF, hospital_id=h1)])
    staff2 = Principal(user_id=uuid.uuid4(), grants=[Grant(Role.HOSPITAL_STAFF, hospital_id=h2)])
    district = Principal(user_id=uuid.uuid4(), grants=[Grant(Role.DISTRICT_AUTHORITY, district_id=d1)])
    other_district = Principal(user_id=uuid.uuid4(), grants=[Grant(Role.DISTRICT_AUTHORITY, district_id=uuid.uuid4())])
    state = Principal(user_id=uuid.uuid4(), grants=[Grant(Role.STATE_AUTHORITY, state_code="JK")])
    patient = Principal(user_id=uuid.uuid4(), grants=[Grant(Role.PATIENT)])
    assert allowed(staff1, msg) and not allowed(staff2, msg)
    assert allowed(district, msg) and not allowed(other_district, msg) and allowed(state, msg)
    assert not allowed(patient, msg)
    referral = {"topic": "referral.updated", "hospital_id": str(h1), "district_id": str(d1),
                "user_id": str(patient.user_id)}
    assert allowed(patient, referral) and allowed(staff1, referral)
    assert not allowed(state, referral) and not allowed(district, referral)  # patient-level: no authority access


def test_stream_rejects_invalid_ticket(client, factory):
    assert client.get("/api/v1/realtime/stream?ticket=bogus").status_code == 401
    patient = factory.patient()
    # An access token is not a stream ticket.
    assert client.get(f"/api/v1/realtime/stream?ticket={patient.token}").status_code == 401


def test_outbox_dispatch_publishes_exactly_once(client, factory, db):
    h = factory.hospital()
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    client.put(f"/api/v1/hospitals/{h.id}/resources/ICU_BED", headers=staff.headers,
               json={"total_capacity": 4, "occupied": 1})

    async def run():
        q = local_bus.subscribe()
        try:
            n1 = await asyncio.to_thread(dispatch_pending, db)
            n2 = await asyncio.to_thread(dispatch_pending, db)
            msg = await asyncio.wait_for(q.get(), timeout=2)
            return n1, n2, msg
        finally:
            local_bus.unsubscribe(q)

    n1, n2, msg = asyncio.run(run())
    assert (n1, n2) == (1, 0)
    assert msg["topic"] == "resource.updated" and msg["payload"]["available"] == 3


def test_suspended_hospital_keys_stop_working(client, factory, db):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    hdr = {"X-Api-Key": _key(client, admin, h.id)["api_key"]}
    assert client.get("/api/v1/integrations/me", headers=hdr).status_code == 200
    h.verification_status = "SUSPENDED"
    db.commit()
    r = client.post("/api/v1/integrations/resource-events", headers=hdr, json={"events": [_event()]})
    assert r.status_code == 403 and r.json()["error"]["code"] == "HOSPITAL_NOT_ACTIVE"
