"""Claiming an OpenStreetMap listing, and per-hospital publication controls enforced on every public path."""

from __future__ import annotations

import copy

import pytest
from sqlalchemy import text

from prana.core.rbac import Role
from prana.directory import service as directory

from .test_hospitals import REG
from .test_maps_directory import osm_files  # noqa: F401  (fixture)

JAMMU = {"lat": 32.7266, "lon": 74.8570}


def _gmc_listing(db, osm_files):  # noqa: F811
    directory.import_osm(db, *osm_files)
    return next(x for x in directory.nearby(db, 32.7266, 74.857, 50) if x["name"].startswith("Government Medical"))


def _claim_body(listing_id, lat=32.74, lon=74.87):
    body = copy.deepcopy(REG)
    body["hospital"].update(name="Government Medical College Jammu", district_code="JK-JMU", city="Jammu",
                            location={"lat": lat, "lon": lon}, registration_number="JK/REG/2026/GMC1")
    body["directory_facility_id"] = str(listing_id)
    return body


# ------------------------------------------------------------------ claims
def test_claim_listing_review_and_link_on_verification(client, factory, db, osm_files):  # noqa: F811
    listing = _gmc_listing(db, osm_files)
    pub = client.get(f"/api/v1/directory/{listing['id']}").json()
    assert pub["claim_status"] == "CLAIMABLE" and pub["district"]["code"] == "JK-JMU"

    r = client.post("/api/v1/hospital-registrations", json=_claim_body(listing["id"]))
    assert r.status_code == 201, r.text
    hid = r.json()["hospital_id"]
    assert client.get(f"/api/v1/directory/{listing['id']}").json()["claim_status"] == "PENDING"
    # A second application for the same listing is refused while the first is open.
    second = _claim_body(listing["id"])
    second["hospital"]["registration_number"] = "JK/REG/2026/GMC2"
    dup = client.post("/api/v1/hospital-registrations", json=second)
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "CLAIM_PENDING"

    admin = factory.user(Role.PLATFORM_ADMIN)
    view = client.get(f"/api/v1/hospitals/{hid}", headers=admin.headers).json()
    claim = view["claimed_listing"]
    assert claim["source_ref"] == "n1" and claim["url"] == "https://www.openstreetmap.org/node/1"
    assert claim["distance_m"] < 50 and claim["far"] is False and claim["linked"] is False

    ok = client.post(f"/api/v1/admin/hospitals/{hid}/verification", headers=admin.headers,
                     json={"to_status": "VERIFIED", "notes": "Registration and location checked"})
    assert ok.status_code == 200, ok.text
    assert client.get(f"/api/v1/directory/{listing['id']}").json()["claim_status"] == "LINKED"
    names = [x["name"] for x in directory.nearby(db, 32.7266, 74.857, 50)]
    assert "Government Medical College Jammu" not in names  # the listing now shows as the connected hospital


def test_claim_far_from_listing_is_flagged_and_linked_listing_cannot_be_claimed(client, factory, db, osm_files):  # noqa: F811
    listing = _gmc_listing(db, osm_files)
    r = client.post("/api/v1/hospital-registrations", json=_claim_body(listing["id"], lat=32.80, lon=74.95))
    hid = r.json()["hospital_id"]
    admin = factory.user(Role.PLATFORM_ADMIN)
    claim = client.get(f"/api/v1/hospitals/{hid}", headers=admin.headers).json()["claimed_listing"]
    assert claim["far"] is True and claim["distance_m"] > 5000
    # Once linked, nobody else can claim it.
    db.execute(text("UPDATE directory_facilities SET linked_hospital_id = :h WHERE id = :l"),
               {"h": hid, "l": listing["id"]})
    db.commit()
    again = _claim_body(listing["id"])
    again["hospital"]["registration_number"] = "JK/REG/2026/GMC3"
    r = client.post("/api/v1/hospital-registrations", json=again)
    assert r.status_code == 409 and r.json()["error"]["code"] == "CLAIM_ALREADY_LINKED"
    assert client.get("/api/v1/directory/00000000-0000-0000-0000-000000000000").status_code == 404


def test_directory_stats_route_still_works(client):
    assert client.get("/api/v1/directory/stats").status_code == 200


# ------------------------------------------------------------------ publication
@pytest.fixture
def published(client, factory):
    h = factory.hospital(name="Publishing Hospital", lat=32.73, lon=74.86)
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    client.put(f"/api/v1/hospitals/{h.id}/services/EMERGENCY_DEPARTMENT", headers=admin.headers,
               json={"status": "AVAILABLE", "is_24x7": True})
    client.put(f"/api/v1/hospitals/{h.id}/resources/ICU_BED", headers=admin.headers,
               json={"total_capacity": 10, "occupied": 4})
    client.put(f"/api/v1/hospitals/{h.id}/resources/VENTILATOR", headers=admin.headers,
               json={"total_capacity": 3, "occupied": 1})
    doc = client.post(f"/api/v1/hospitals/{h.id}/doctors", headers=admin.headers, json={
        "full_name": "Dr Private Name", "registration_number": "JKMC-9", "specialty_code": "CARDIOLOGY"}).json()
    assert doc.get("id"), doc
    return h, admin, staff


def test_defaults_publish_counts_equipment_and_names(client, published):
    h, admin, _ = published
    got = client.get(f"/api/v1/hospitals/{h.id}/publication", headers=admin.headers).json()
    assert got["settings"] == {"availability_detail": "counts", "show_equipment": True, "roster": "names",
                               "show_email": True, "show_website": True}
    avail = client.get(f"/api/v1/hospitals/{h.id}/availability").json()
    icu = next(i for i in avail["items"] if i["resource_code"] == "ICU_BED")
    assert icu["available"] == 6 and avail["counts_published"] is True


def test_status_only_hides_counts_everywhere_but_keeps_status_and_freshness(client, published):
    h, admin, staff = published
    r = client.put(f"/api/v1/hospitals/{h.id}/publication", headers=admin.headers,
                   json={"availability_detail": "status_only", "show_equipment": False, "roster": "specialties_only",
                         "show_email": False, "show_website": True})
    assert r.status_code == 200, r.text
    avail = client.get(f"/api/v1/hospitals/{h.id}/availability").json()
    assert avail["counts_published"] is False
    assert [i["resource_code"] for i in avail["items"]] == ["ICU_BED"]  # equipment hidden
    icu = avail["items"][0]
    assert icu["available"] is None and icu["total_capacity"] is None
    assert icu["status"] == "AVAILABLE" and icu["reported_at"] and icu["source"]  # always public

    found = client.post("/api/v1/discover", json={"location": JAMMU, "need_code": "CARDIAC_EMERGENCY"}).json()
    res = next(x for x in found["results"] if x["hospital"]["id"] == str(h.id))
    assert all(r["available"] is None for r in res["resources"])
    assert not any(ch.isdigit() for line in res["explanation"] if "reported available" in line
                   for ch in line.split("reported available")[0])
    assert res["hospital"]["email"] is None

    roster = client.get(f"/api/v1/hospitals/{h.id}/doctors").json()["items"]
    assert roster and roster[0]["full_name"] is None and roster[0]["specialty_code"] == "CARDIOLOGY"
    # The hospital's own staff still see everything.
    assert client.get(f"/api/v1/hospitals/{h.id}/doctors", headers=staff.headers).json()["items"][0]["full_name"] \
        == "Dr Private Name"


def test_hidden_roster_and_validation_and_permissions(client, published):
    h, admin, staff = published
    assert client.put(f"/api/v1/hospitals/{h.id}/publication", headers=admin.headers,
                      json={"roster": "everyone's phone numbers"}).status_code == 422
    assert client.put(f"/api/v1/hospitals/{h.id}/publication", headers=admin.headers,
                      json={"unknown_field": True}).status_code == 422
    assert client.put(f"/api/v1/hospitals/{h.id}/publication", headers=staff.headers,
                      json={"roster": "hidden"}).status_code == 403
    client.put(f"/api/v1/hospitals/{h.id}/publication", headers=admin.headers, json={"roster": "hidden"})
    body = client.get(f"/api/v1/hospitals/{h.id}/doctors").json()
    assert body["items"] == [] and body["roster_published"] is False
