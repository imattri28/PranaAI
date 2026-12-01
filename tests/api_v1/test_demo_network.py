"""Synthetic demo network: the seeder builds a consistent network and the live simulator keeps it honest.

The seeder's history windows are shortened here so the test stays fast; everything else is the real code path.
"""

from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import func, select

from prana.core.security import utcnow
from prana.demo import catalogue, profiles
from prana.demo import seed as demo
from prana.demo import simulate
from prana.hospitals.models import Hospital
from prana.identity.models import User
from prana.patients.models import PatientProfile
from prana.referrals.models import ReferralRequest
from prana.resources import service as resources
from prana.resources.models import ResourceInventory


@pytest.fixture
def seeded(db, monkeypatch):
    monkeypatch.setattr(demo, "SNAPSHOT_DAYS", 1)
    monkeypatch.setattr(demo, "EVENT_DAYS", {"portal": 1, "stale": 1, "hmis": 1, "api": 1})
    monkeypatch.setattr(demo, "REQUEST_DAYS", 3)
    monkeypatch.setattr(demo, "VISIT_DAYS", (-1, 2))
    monkeypatch.setattr(demo, "ROSTER_DAYS", (-1, 2))
    counts = demo.seed(db, password="Correct-Horse-42", patients=80, log=lambda _m: None)
    db.expire_all()
    return counts


def test_seed_builds_a_consistent_synthetic_network(db, seeded):
    hospitals = db.execute(select(Hospital)).scalars().all()
    verified = [h for h in hospitals if h.verification_status == "VERIFIED"]
    assert len(verified) == len(catalogue.FACILITIES)
    assert len(hospitals) == len(catalogue.FACILITIES) + len(catalogue.PENDING_APPLICATIONS)
    assert all(h.is_synthetic for h in hospitals)
    assert not any("demo" in h.name.lower() for h in hospitals)  # fictional, realistic names
    assert {h.district_id for h in verified} == {h.district_id for h in verified}  # sanity
    assert len({h.district_id for h in verified}) == 20  # every district has a connected facility
    assert db.execute(select(func.count()).select_from(User).where(User.is_synthetic.is_(False))).scalar_one() == 0

    # Freshness: stale-style facilities are stale, everyone else is within their window right after seeding.
    th = resources.thresholds(db, [h.id for h in verified])
    now = utcnow()
    for h in verified:
        f = profiles.BY_NAME[h.name]
        rows = db.execute(select(ResourceInventory).where(ResourceInventory.hospital_id == h.id)).scalars().all()
        assert rows, h.name
        statuses = {resources.availability_status(i, th[(h.id, i.resource_code)], now) for i in rows}
        if f.style == "stale":
            # Stopped reporting hours ago: everything with a short freshness window is stale (equipment such as
            # X-ray has a 12-hour window and may legitimately still be current).
            short = [i for i in rows if th[(h.id, i.resource_code)] <= 240]
            assert short and all(resources.availability_status(i, th[(h.id, i.resource_code)], now) == "STALE"
                                 for i in short), h.name
        else:
            assert "STALE" not in statuses and "UNKNOWN" not in statuses, (h.name, statuses)

    # Live bed holds placed through the real path: each active hold is one reserved bed.
    holds = db.execute(select(ReferralRequest).where(ReferralRequest.held_resource_code.is_not(None),
                                                     ReferralRequest.bed_hold_released_at.is_(None))).scalars().all()
    assert len(holds) == seeded["beds_held_now"] >= 1
    reserved = db.execute(select(func.sum(ResourceInventory.reserved))).scalar_one()
    assert reserved == len(holds)
    assert seeded["requests_open"] == 10 and seeded["opd_visits"] > 100 and seeded["doctors"] > 300


def test_seeded_first_person_intakes_match_the_patient(db, seeded):
    from prana.triage.models import SymptomAssessment

    rows = db.execute(select(SymptomAssessment, PatientProfile).join(
        PatientProfile, PatientProfile.user_id == SymptomAssessment.patient_user_id)).all()
    year = utcnow().year
    checked = 0
    for a, p in rows:
        intake = next((i for i in profiles.SEED_INTAKES if i["text"] == a.symptoms_text), None)
        assert intake is not None, "every seeded intake comes from the corpus"
        assert intake["id"] not in profiles.NOT_SEEDED
        about_other = (intake.get("age") or 35) < 18 or profiles.ABOUT_SOMEONE_ELSE.search(
            intake.get("translation") or intake["text"])
        if not about_other and p.year_of_birth:
            assert abs((year - p.year_of_birth) - intake["age"]) <= 6, (intake["id"], year - p.year_of_birth)
            checked += 1
    assert checked > 20


def test_seed_refuses_twice_and_wipe_protects_real_data(db, seeded, factory):
    with pytest.raises(demo.SeedRefused):
        demo.seed(db, password="Correct-Horse-42", patients=5)
    real = factory.hospital(name="Real Community Hospital")
    real.is_synthetic = False  # a real tenant (the factory marks its hospitals synthetic by default)
    db.commit()
    with pytest.raises(demo.SeedRefused):
        demo.wipe(db)
    assert db.execute(select(func.count()).select_from(Hospital)).scalar_one() > len(catalogue.FACILITIES)


def test_wipe_then_reseed(db, seeded, monkeypatch):
    demo.wipe(db)
    assert db.execute(select(func.count()).select_from(Hospital)).scalar_one() == 0
    assert db.execute(select(func.count()).select_from(User)).scalar_one() == 0
    counts = demo.seed(db, password="Correct-Horse-42", patients=30, log=lambda _m: None)
    assert counts["hospitals"] == len(catalogue.FACILITIES)


def test_simulator_reports_answers_and_never_touches_real_patients(db, seeded, factory, client, monkeypatch):
    # A real patient asks a synthetic hospital; the simulator must leave that request alone.
    real = factory.patient(phone="9811122233", name="Real Person")
    tims = db.execute(select(Hospital).where(Hospital.name == "Tawi Institute of Medical Sciences")).scalar_one()
    r = client.post("/api/v1/referrals", headers=real.headers, json={
        "hospital_id": str(tims.id), "urgency": "ROUTINE", "share_consent": True, "contact_phone": "+919811122233"})
    assert r.status_code == 201, r.text
    real_id = r.json()["id"]

    later = utcnow() + timedelta(minutes=40)
    monkeypatch.setattr(simulate, "utcnow", lambda: later)
    before = {i.id: i.reported_at for i in db.execute(select(ResourceInventory)).scalars()}
    out = simulate.tick(db, {"last_request_at": later})  # no new synthetic request this tick
    db.expire_all()
    assert out["reports"] > 100
    assert out["answered"] > 0  # open synthetic requests were acknowledged or decided
    after = {i.id: i for i in db.execute(select(ResourceInventory)).scalars()}
    stale_names = {f.name for f in catalogue.FACILITIES if f.style == "stale"}
    stale_ids = {h.id for h in db.execute(select(Hospital).where(Hospital.name.in_(stale_names))).scalars()}
    for iid, inv in after.items():
        if inv.hospital_id in stale_ids:
            assert inv.reported_at == before[iid]  # a facility that stopped reporting stays silent
    real_req = db.get(ReferralRequest, real_id)
    assert real_req.status == "SUBMITTED"


def test_simulator_creates_requests_through_the_real_path(db, seeded):
    n_before = db.execute(select(func.count()).select_from(ReferralRequest)).scalar_one()
    out = simulate.tick(db, {})
    db.expire_all()
    assert out.get("new_request") == 1
    assert db.execute(select(func.count()).select_from(ReferralRequest)).scalar_one() == n_before + 1


def test_simulator_does_nothing_in_production_like_environments(db, seeded, monkeypatch):
    from prana.core import config

    s = config.get_settings()
    monkeypatch.setattr(type(s), "is_production_like", property(lambda self: True))
    assert simulate.tick(db, {}) == {}


def test_simulator_pauses_only_after_a_person_edits(db, seeded, monkeypatch):
    """Updates by the synthetic desk staff (e.g. placing a bed hold) never pause the simulator; an edit by someone
    else (a presenter signed in as the hospital admin) is left alone briefly, and never long enough to go stale."""
    from prana.identity.models import RoleAssignment

    tims = db.execute(select(Hospital).where(Hospital.name == "Tawi Institute of Medical Sciences")).scalar_one()
    roles = {r.role: r.user_id for r in db.execute(select(RoleAssignment).where(
        RoleAssignment.hospital_id == tims.id)).scalars()}
    rows = {i.resource_code: i for i in db.execute(select(ResourceInventory).where(
        ResourceInventory.hospital_id == tims.id)).scalars()}
    now = utcnow()
    by_desk, by_admin = rows["ICU_BED"], rows["EMERGENCY_BED"]
    by_desk.reported_by, by_desk.reported_at = f"user:{roles['HOSPITAL_STAFF']}", now - timedelta(minutes=12)
    by_admin.reported_by, by_admin.reported_at = f"user:{roles['HOSPITAL_ADMIN']}", now - timedelta(minutes=12)
    db.commit()
    assert simulate.MANUAL_PAUSE < timedelta(minutes=30)
    simulate.tick(db, {"last_request_at": now})
    db.expire_all()
    assert db.get(ResourceInventory, by_desk.id).reported_at > now - timedelta(minutes=1)  # kept fresh
    assert db.get(ResourceInventory, by_admin.id).reported_at < now - timedelta(minutes=11)  # left alone
