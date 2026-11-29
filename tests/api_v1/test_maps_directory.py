"""Road routing fallback, urgency-specific ranking, the OpenStreetMap hospital directory, model safety caps,
speech proxy validation."""

from __future__ import annotations

import json

import pytest

from prana.core.rbac import Role
from prana.directory import service as directory
from prana.geo import routing
from prana.triage import engines

from .test_intake_and_holds import FakeEngine

JAMMU = {"lat": 32.7266, "lon": 74.8570}


@pytest.fixture
def model():
    def use(**kw):
        e = FakeEngine(**kw)
        engines.set_engine_for_tests(e)
        return e
    yield use
    engines.set_engine_for_tests(None)


def _assess(client, patient, **body):
    r = client.post("/api/v1/triage/assessments", headers=patient.headers, json=body)
    assert r.status_code == 201, r.text
    return r.json()


# ------------------------------------------------------------------ model safety caps
def test_model_alone_cannot_declare_an_emergency(client, factory, model):
    model(data={"symptoms": [{"name": "fever"}], "need_code": "GENERAL_CONSULTATION", "urgency": "EMERGENCY",
                "summary_en": "Fever."})
    a = _assess(client, factory.patient(), symptoms_text="fever and cough for two days")
    assert a["decision"]["urgency"] == "URGENT"  # one level up from ROUTINE, never straight to EMERGENCY
    assert a["decision"]["model_flagged_emergency"] is True
    assert any("112" in b for b in a["decision"]["basis"])


def test_model_cannot_pick_an_emergency_need_without_a_red_flag(client, factory, model):
    model(data={"symptoms": [{"name": "knee pain"}], "need_code": "NEWBORN_CARE", "urgency": "ROUTINE",
                "summary_en": "Knee pain."})
    a = _assess(client, factory.patient(), symptoms_text="my knee hurts after cricket")
    assert a["decision"]["need"]["code"] == "GENERAL_CONSULTATION" and a["decision"]["urgency"] == "ROUTINE"


def test_model_need_used_when_rules_find_nothing(client, factory, model):
    model(data={"symptoms": [{"name": "kidney failure follow-up"}], "need_code": "DIALYSIS", "urgency": "ROUTINE",
                "summary_en": "Needs dialysis."})
    a = _assess(client, factory.patient(), symptoms_text="mera sugar wala ilaaj aur gurde ka session")
    assert a["decision"]["need"]["code"] == "DIALYSIS"


def test_speech_translation_feeds_the_red_flag_rules(client, factory, model):
    model(status="UNAVAILABLE")
    # Urdu script is not covered by the rules; the English translation from the speech service is.
    a = _assess(client, factory.patient(), symptoms_text="سینے میں درد ہے", input_mode="SPEECH", language="ur-IN",
                translation_en="I have chest pain")
    assert a["decision"]["urgency"] == "EMERGENCY"
    assert a["reported"]["symptoms_text_en"] == "I have chest pain"


# ------------------------------------------------------------------ routing + ranking
def test_routing_falls_back_to_a_labelled_estimate(monkeypatch):
    from prana.core.config import get_settings

    monkeypatch.setattr(get_settings(), "osrm_url", "http://127.0.0.1:9")  # nothing listens here
    legs = routing.table((32.73, 74.86), [(32.92, 75.14)])
    assert legs[0].source == "estimate" and legs[0].minutes > 0
    r = routing.route((32.73, 74.86), (32.92, 75.14))
    assert r["source"] == "estimate" and len(r["geometry"]) == 2


def test_route_endpoint_validates_coordinates(client):
    assert client.get("/api/v1/route", params={"from_lat": 32.7, "from_lon": 74.8, "to_lat": 32.9,
                                               "to_lon": 75.1}).status_code == 200
    assert client.get("/api/v1/route", params={"from_lat": 99, "from_lon": 74.8, "to_lat": 32.9,
                                               "to_lon": 75.1}).status_code == 422


def test_routine_care_prefers_the_near_hospital_over_a_far_specialist(client, factory):
    from datetime import timedelta

    from prana.core.security import utcnow

    near = factory.hospital(name="Near General", lat=32.73, lon=74.86)
    far = factory.hospital(name="Far With Physician", lat=33.15, lon=75.20)  # ~55 km away
    for h in (near, far):
        admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
        client.put(f"/api/v1/hospitals/{h.id}/services/OUTPATIENT", headers=admin.headers,
                   json={"status": "AVAILABLE", "is_24x7": True})
        if h is far:
            doc = client.post(f"/api/v1/hospitals/{h.id}/doctors", headers=admin.headers, json={
                "full_name": "Dr Gen", "registration_number": "JKMC-123", "specialty_code": "GENERAL_MEDICINE"}).json()
            now = utcnow()
            s = client.post(f"/api/v1/hospitals/{h.id}/shifts", headers=admin.headers, json={
                "doctor_id": doc["id"], "kind": "ON_DUTY", "starts_at": (now - timedelta(hours=1)).isoformat(),
                "ends_at": (now + timedelta(hours=5)).isoformat()}).json()
            client.post(f"/api/v1/hospitals/{h.id}/shifts/{s['id']}/confirm", headers=admin.headers)
    body = client.post("/api/v1/discover", json={"location": JAMMU, "need_code": "GENERAL_CONSULTATION"}).json()
    names = [r["hospital"]["name"] for r in body["results"]]
    assert names[0] == "Near General", names
    assert body["method"]["urgency"] == "ROUTINE" and body["method"]["weights"]["travel"] == 45
    assert body["results"][0]["travel_source"] == "estimate"  # no OSRM in tests: labelled as an estimate


# ------------------------------------------------------------------ OpenStreetMap directory
def _square(lat, lon, d):
    return {"type": "Polygon", "coordinates": [[[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d],
                                                [lon - d, lat + d], [lon - d, lat - d]]]}


def _write_seq(path, features):
    with open(path, "w", encoding="utf-8") as f:
        for feat in features:
            f.write("\x1e" + json.dumps(feat) + "\n")


@pytest.fixture
def osm_files(tmp_path):
    districts = tmp_path / "d.geojsonseq"
    hospitals = tmp_path / "h.geojsonseq"
    _write_seq(districts, [
        {"type": "Feature", "id": "r1", "geometry": _square(32.73, 74.86, 0.3),
         "properties": {"name": "Jammu district", "admin_level": "5", "boundary": "administrative"}},
        {"type": "Feature", "id": "r2", "geometry": _square(32.73, 74.86, 0.5),  # a tehsil with the same name
         "properties": {"name": "Jammu", "admin_level": "6", "boundary": "administrative"}},
    ])
    _write_seq(hospitals, [
        {"type": "Feature", "id": "n1", "geometry": {"type": "Point", "coordinates": [74.87, 32.74]},
         "properties": {"amenity": "hospital", "name": "Government Medical College Jammu", "emergency": "yes",
                        "phone": "+91 191 2584290", "operator:type": "government"}},
        {"type": "Feature", "id": "w2", "geometry": _square(32.7401, 74.8701, 0.0003),  # same hospital as a building
         "properties": {"amenity": "hospital", "name": "Government Medical College, Jammu"}},
        {"type": "Feature", "id": "n3", "geometry": {"type": "Point", "coordinates": [74.80, 32.70]},
         "properties": {"amenity": "hospital", "name": "City Nursing Home"}},
        {"type": "Feature", "id": "n4", "geometry": {"type": "Point", "coordinates": [74.85, 32.71]},
         "properties": {"amenity": "hospital"}},  # unnamed
        {"type": "Feature", "id": "n5", "geometry": {"type": "Point", "coordinates": [74.85, 32.72]},
         "properties": {"amenity": "hospital", "name": "Veterinary Hospital Gandhinagar"}},
        {"type": "Feature", "id": "n6", "geometry": {"type": "Point", "coordinates": [73.47, 34.37]},
         "properties": {"amenity": "hospital", "name": "Outside J&K Hospital"}},
    ])
    return str(hospitals), str(districts)


def test_osm_import_places_filters_and_is_idempotent(db, osm_files):
    r = directory.import_osm(db, *osm_files)
    assert (r.imported, r.skipped_unnamed, r.skipped_outside, r.skipped_other) == (3, 1, 1, 1)
    r2 = directory.import_osm(db, *osm_files)
    assert r2.imported == 0 and r2.updated == 3
    near = directory.nearby(db, 32.7266, 74.857, 50)
    names = [x["name"] for x in near]
    assert names.count("Government Medical College Jammu") + names.count("Government Medical College, Jammu") == 1
    gmc = next(x for x in near if x["name"].startswith("Government Medical College"))
    assert gmc["facility_type"] == "MEDICAL_COLLEGE" and gmc["district"] == "Jammu"
    nh = next(x for x in near if x["name"] == "City Nursing Home")
    assert nh["facility_type"] == "NURSING_HOME" and nh["phone"] is None


def test_discover_returns_directory_without_availability_and_skips_linked(client, factory, db, osm_files):
    directory.import_osm(db, *osm_files)
    body = client.post("/api/v1/discover", json={"location": JAMMU, "need_code": "GENERAL_CONSULTATION"}).json()
    d = body["directory"]
    assert d and all("resources" not in x and "available" not in x for x in d)
    assert all(x["source"] == "OpenStreetMap" and x["travel_source"] in ("osrm", "estimate") for x in d)
    # Emergency searches leave out nursing homes and clinics when better options exist.
    em = client.post("/api/v1/discover", json={"location": JAMMU, "need_code": "EMERGENCY_CARE"}).json()["directory"]
    assert [x["name"] for x in em] == ["Government Medical College Jammu"] or \
        [x["name"] for x in em] == ["Government Medical College, Jammu"]
    # Once the real hospital is onboarded (non-synthetic, at the same place), its listing is no longer shown.
    h = factory.hospital(name="GMC Jammu (onboarded)", lat=32.74, lon=74.87)
    db.execute(__import__("sqlalchemy").text("UPDATE hospitals SET is_synthetic = false WHERE id = :i"), {"i": h.id})
    db.commit()
    assert directory.link_to_hospitals(db) >= 1
    db.commit()
    names = [x["name"] for x in directory.nearby(db, 32.7266, 74.857, 50)]
    assert not any(n.startswith("Government Medical College") for n in names)


# ------------------------------------------------------------------ speech proxy
def test_speech_endpoint_requires_auth_and_validates(client, factory, monkeypatch):
    from prana.core.config import get_settings

    assert client.post("/api/v1/speech/transcribe", content=b"x" * 3000,
                       headers={"content-type": "audio/webm"}).status_code == 401
    p = factory.patient()
    monkeypatch.setattr(get_settings(), "speech_url", None)
    r = client.post("/api/v1/speech/transcribe", content=b"x" * 3000, headers={**p.headers, "content-type": "audio/webm"})
    assert r.status_code == 503 and r.json()["error"]["code"] == "SPEECH_UNAVAILABLE"
    monkeypatch.setattr(get_settings(), "speech_url", "http://127.0.0.1:9")
    r = client.post("/api/v1/speech/transcribe", content=b"x", headers={**p.headers, "content-type": "text/plain"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "AUDIO_FORMAT"
    r = client.post("/api/v1/speech/transcribe", content=b"x" * (4 * 1024 * 1024),
                    headers={**p.headers, "content-type": "audio/webm"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "AUDIO_TOO_LARGE"
    r = client.post("/api/v1/speech/transcribe", content=b"x" * 3000, headers={**p.headers, "content-type": "audio/webm"})
    assert r.status_code == 503  # service unreachable: honest error, never a fake transcript
    assert client.get("/api/v1/speech/status").json()["available"] is False
