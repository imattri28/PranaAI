"""GET /public/overview: the home page's live network summary (public, read-only, no patient data)."""

from __future__ import annotations

from sqlalchemy import text

from prana.core.rbac import Role
from prana.directory import service as directory

from .test_maps_directory import osm_files  # noqa: F401  (fixture)

URL = "/api/v1/public/overview"
UPDATE_KEYS = {"hospital", "resource_code", "name", "category", "available", "status", "reported_at", "source",
               "age_minutes", "freshness_threshold_minutes", "counts_hidden"}


def _report(client, h, actor, code, total, occupied):
    r = client.put(f"/api/v1/hospitals/{h.id}/resources/{code}", headers=actor.headers,
                   json={"total_capacity": total, "occupied": occupied})
    assert r.status_code == 200, r.text


def test_empty_platform_has_no_icu_figure(client):
    r = client.get(URL)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["counts"]["connected_hospitals"] == 0 and body["counts"]["districts_covered"] == 0
    assert body["counts"]["districts_total"] == 20
    assert body["icu_beds"]["available"] is None and body["icu_beds"]["hospitals_reporting"] == 0
    assert body["hospitals"] == [] and body["updates"] == [] and body["listings"] == []
    assert body["attribution"] == "© OpenStreetMap contributors" and "not a booking" in body["disclaimer"]
    assert "max-age" in r.headers["cache-control"]


def test_only_verified_active_hospitals_are_shown(client, factory, db):
    a = factory.hospital(name="Verified Jammu", district="JK-JMU")
    b = factory.hospital(name="Verified Srinagar", district="JK-SGR", lat=34.08, lon=74.80)
    factory.hospital(name="Pending", status="PENDING")
    factory.hospital(name="Suspended", status="SUSPENDED")
    gone = factory.hospital(name="Inactive", district="JK-ANT", lat=33.73, lon=75.15)
    db.execute(text("UPDATE hospitals SET is_active = false WHERE id = :i"), {"i": gone.id})
    db.commit()

    body = client.get(URL).json()
    assert {x["id"] for x in body["hospitals"]} == {str(a.id), str(b.id)}
    assert body["counts"]["connected_hospitals"] == 2 and body["counts"]["districts_covered"] == 2
    point = next(x for x in body["hospitals"] if x["id"] == str(b.id))
    assert point["district_code"] == "JK-SGR" and point["lat"] == 34.08 and point["lon"] == 74.8
    assert point["last_updated"] is None and point["is_synthetic"] is True
    assert set(point) == {"id", "name", "hospital_type", "district", "district_code", "lat", "lon", "last_updated",
                          "is_synthetic"}


def test_status_only_hospital_contributes_status_but_never_counts(client, factory):
    counts = factory.hospital(name="Counts Hospital")
    hidden = factory.hospital(name="Status Only Hospital", district="JK-UDH", lat=32.92, lon=75.14)
    a1 = factory.user(Role.HOSPITAL_ADMIN, hospital=counts)
    a2 = factory.user(Role.HOSPITAL_ADMIN, hospital=hidden)
    r = client.put(f"/api/v1/hospitals/{hidden.id}/publication", headers=a2.headers,
                   json={"availability_detail": "status_only", "show_equipment": False})
    assert r.status_code == 200, r.text
    _report(client, counts, a1, "ICU_BED", 10, 4)   # 6 free, published
    _report(client, hidden, a2, "ICU_BED", 8, 1)    # 7 free, not published
    _report(client, hidden, a2, "VENTILATOR", 3, 1)  # equipment hidden by this hospital

    body = client.get(URL).json()
    icu = body["icu_beds"]
    assert icu["available"] == 6 and icu["hospitals_reporting"] == 1 and icu["hospitals_status_only"] == 1
    assert icu["latest_report_at"] is not None

    assert all(set(u) == UPDATE_KEYS for u in body["updates"])  # nothing else (no patient data, no raw counts)
    assert not any(u["resource_code"] == "VENTILATOR" for u in body["updates"])
    mine = next(u for u in body["updates"] if u["hospital"]["id"] == str(hidden.id))
    assert mine["available"] is None and mine["counts_hidden"] is True
    assert mine["status"] == "AVAILABLE" and mine["reported_at"] and mine["source"] == "PORTAL"
    shown = next(u for u in body["updates"] if u["hospital"]["id"] == str(counts.id))
    assert shown["available"] == 6 and shown["counts_hidden"] is False
    assert shown["hospital"]["name"] == "Counts Hospital" and shown["hospital"]["district"] == "Jammu"
    assert next(x for x in body["hospitals"] if x["id"] == str(counts.id))["last_updated"] is not None


def test_stale_reports_are_left_out_of_the_icu_total(client, factory, db):
    h = factory.hospital(name="Quiet Hospital")
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    _report(client, h, admin, "ICU_BED", 10, 2)
    db.execute(text("UPDATE resource_inventory SET reported_at = now() - interval '3 hours', "
                    "received_at = now() - interval '3 hours' WHERE hospital_id = :i"), {"i": h.id})
    db.commit()
    body = client.get(URL).json()
    assert body["icu_beds"]["available"] is None and body["icu_beds"]["hospitals_not_current"] == 1
    assert body["updates"][0]["status"] == "STALE"


def test_updates_are_newest_first_and_capped(client, factory):
    h = factory.hospital(name="Busy Hospital")
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    codes = ["ICU_BED", "EMERGENCY_BED", "HDU_BED", "NICU_BED", "PICU_BED", "GENERAL_BED", "MATERNITY_BED",
             "ISOLATION_BED", "BURN_BED", "PRIVATE_ROOM"]
    for code in codes:
        _report(client, h, admin, code, 5, 1)
    updates = client.get(URL).json()["updates"]
    assert len(updates) == 8
    assert updates[0]["resource_code"] == "PRIVATE_ROOM"
    assert [u["reported_at"] for u in updates] == sorted((u["reported_at"] for u in updates), reverse=True)


def test_listings_are_points_only_and_skip_linked_ones(client, factory, db, osm_files):  # noqa: F811
    directory.import_osm(db, *osm_files)
    body = client.get(URL).json()
    # n1 and w2 are the same hospital (a point and its building), merged into one listing.
    assert body["counts"]["osm_listed"] == 2 and len(body["listings"]) == 2
    assert all(isinstance(p, list) and len(p) == 2 for p in body["listings"])
    lat, lon = body["listings"][0]
    assert 32 < lat < 35 and 73 < lon < 77

    h = factory.hospital(name="GMC Jammu (onboarded)", lat=32.74, lon=74.87)
    db.execute(text("UPDATE hospitals SET is_synthetic = false WHERE id = :i"), {"i": h.id})
    db.commit()
    assert directory.link_to_hospitals(db) >= 1
    db.commit()
    body = client.get(URL).json()
    assert body["counts"]["osm_listed"] == 2  # still listed from OpenStreetMap...
    assert len(body["listings"]) < 2  # ...but drawn once, as the connected hospital
    assert str(h.id) in {x["id"] for x in body["hospitals"]}
