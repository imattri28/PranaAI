"""Command-centre analytics: scope enforcement, aggregation, shortages vs no-data, privacy, worker jobs."""

from __future__ import annotations

import json

from sqlalchemy import text

from prana.analytics.service import take_snapshot
from prana.core.rbac import Role
from prana.worker import raise_stale_alerts


def _report(client, actor, hid, code, total, occupied, oos=0):
    r = client.put(f"/api/v1/hospitals/{hid}/resources/{code}", headers=actor.headers,
                   json={"total_capacity": total, "occupied": occupied, "out_of_service": oos})
    assert r.status_code == 200, r.text


def _world(client, factory):
    jmu1 = factory.hospital(name="Jammu A", district="JK-JMU")
    jmu2 = factory.hospital(name="Jammu B", district="JK-JMU")
    sgr = factory.hospital(name="Srinagar A", district="JK-SGR", lat=34.08, lon=74.8)
    pending = factory.hospital(name="Pending", district="JK-JMU", status="PENDING")
    staff = {h.id: factory.user(Role.HOSPITAL_STAFF, hospital=h) for h in (jmu1, jmu2, sgr, pending)}
    _report(client, staff[jmu1.id], jmu1.id, "ICU_BED", 10, 10)      # critical: 0 available
    _report(client, staff[jmu2.id], jmu2.id, "ICU_BED", 20, 12)
    _report(client, staff[sgr.id], sgr.id, "ICU_BED", 30, 10)
    _report(client, staff[pending.id], pending.id, "ICU_BED", 99, 0)  # unverified: excluded from aggregates
    return jmu1, jmu2, sgr, staff


def test_state_overview_aggregates_and_excludes_unverified(client, factory):
    _world(client, factory)
    state = factory.user(Role.STATE_AUTHORITY, state_code="JK")
    r = client.get("/api/v1/analytics/states/JK/overview", headers=state.headers)
    assert r.status_code == 200, r.text
    body = r.json()
    icu = next(x for x in body["resources"] if x["resource_code"] == "ICU_BED")
    assert icu["operational_capacity"] == 60 and icu["available"] == 28 and icu["hospitals_reporting"] == 3
    assert body["hospitals"]["verified"] == 3 and body["hospitals"]["by_status"]["PENDING"] == 1
    jammu = next(d for d in body["districts"] if d["code"] == "JK-JMU")
    assert jammu["icu_available"] == 8 and jammu["shortage_hospitals"] == 1
    assert len(body["districts"]) == 20
    csv = client.get("/api/v1/analytics/states/JK/report.csv", headers=state.headers)
    assert csv.status_code == 200 and csv.text.startswith("district,division")


def test_district_authority_scoped_to_own_district(client, factory):
    jmu1, _, sgr, _ = _world(client, factory)
    d_jmu = factory.district("JK-JMU")
    d_sgr = factory.district("JK-SGR")
    auth = factory.user(Role.DISTRICT_AUTHORITY, district=d_jmu)
    assert client.get("/api/v1/analytics/states/JK/overview", headers=auth.headers).status_code == 403
    ok = client.get(f"/api/v1/analytics/districts/{d_jmu.id}/overview", headers=auth.headers)
    assert ok.status_code == 200 and {h["name"] for h in ok.json()["hospitals_detail"]} >= {"Jammu A", "Jammu B"}
    assert client.get(f"/api/v1/analytics/districts/{d_sgr.id}/overview", headers=auth.headers).status_code == 404
    shortages = client.get("/api/v1/analytics/shortages", headers=auth.headers).json()
    assert [s["hospital"] for s in shortages["shortages"]] == ["Jammu A"]
    assert shortages["shortages"][0]["severity"] == "CRITICAL"


def test_non_authorities_denied(client, factory):
    h = factory.hospital()
    for actor in (factory.patient(), factory.user(Role.HOSPITAL_ADMIN, hospital=h)):
        assert client.get("/api/v1/analytics/states/JK/overview", headers=actor.headers).status_code == 403
        assert client.get("/api/v1/analytics/shortages", headers=actor.headers).status_code == 403


def test_stale_reported_as_no_data_not_shortage(client, factory, db):
    jmu1, *_ = _world(client, factory)
    db.execute(text("UPDATE resource_inventory SET reported_at = now() - interval '2 hours' WHERE hospital_id=:h"),
               {"h": jmu1.id})
    db.commit()
    state = factory.user(Role.STATE_AUTHORITY, state_code="JK")
    s = client.get("/api/v1/analytics/shortages", headers=state.headers).json()
    assert all(x["hospital"] != "Jammu A" for x in s["shortages"])
    assert [x["hospital"] for x in s["no_data"]] == ["Jammu A"]
    overview = client.get("/api/v1/analytics/states/JK/overview", headers=state.headers).json()
    assert overview["hospitals"]["not_reporting"] == 1 and overview["data_freshness_pct"] < 100


def test_aggregates_contain_no_patient_identifiers(client, factory):
    jmu1, *_ = _world(client, factory)
    patient = factory.patient(phone="9797111222", name="Zainab Unique-Name")
    client.post("/api/v1/referrals", headers=patient.headers,
                json={"hospital_id": str(jmu1.id), "share_consent": True, "patient_note": "secret-note-xyz"})
    state = factory.user(Role.STATE_AUTHORITY, state_code="JK")
    payloads = [client.get(u, headers=state.headers).text for u in (
        "/api/v1/analytics/states/JK/overview", "/api/v1/analytics/shortages",
        f"/api/v1/analytics/districts/{factory.district('JK-JMU').id}/overview")]
    blob = " ".join(payloads)
    for needle in ("9797111222", "Zainab", "secret-note-xyz", str(patient.user_id)):
        assert needle not in blob
    assert json.loads(payloads[0])["referrals_24h"] == {"SUBMITTED": 1}


def test_snapshot_and_trends(client, factory, db):
    _world(client, factory)
    assert take_snapshot(db) == 3
    assert take_snapshot(db) == 3  # idempotent per hour bucket
    state = factory.user(Role.STATE_AUTHORITY, state_code="JK")
    t = client.get("/api/v1/analytics/trends?resource_code=ICU_BED&hours=2", headers=state.headers).json()
    assert len(t["points"]) == 1 and t["points"][0]["available"] == 28


def test_stale_alert_raised_once(client, factory, db):
    jmu1, *_ = _world(client, factory)
    db.execute(text("UPDATE resource_inventory SET reported_at = now() - interval '2 hours' WHERE hospital_id=:h"),
               {"h": jmu1.id})
    db.commit()
    assert raise_stale_alerts(db) == 1
    assert raise_stale_alerts(db) == 0


def test_hospital_analytics_tenant_scoped(client, factory):
    jmu1, jmu2, _, staff = _world(client, factory)
    r = client.get(f"/api/v1/hospitals/{jmu1.id}/analytics", headers=staff[jmu1.id].headers)
    assert r.status_code == 200 and r.json()["update_events_7d"] == {"APPLIED": 1}
    assert client.get(f"/api/v1/hospitals/{jmu2.id}/analytics", headers=staff[jmu1.id].headers).status_code == 404
