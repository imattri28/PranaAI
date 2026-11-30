"""Keep the SYNTHETIC network alive (development only): run by the worker when DEMO_SIMULATION_ENABLED=true.

Each tick, for synthetic hospitals only:
* hospitals report bed/equipment changes at their own cadence (portal staff, HMIS agent or REST API), so figures stay
  fresh and dashboards move; facilities in the catalogue marked "stale" keep not reporting;
* now and then a synthetic patient sends a request through the real submit path (rules + recorded model output);
* hospital staff acknowledge and answer synthetic patients' requests after a realistic delay, sometimes holding a bed;
  patients with a held bed arrive; duty shifts are confirmed as they start and rosters are extended day by day;
* today's OPD queue moves along (check-in, done).

It never touches a request or visit from a real (non-synthetic) patient, and never sends SMS (synthetic patients have
no SMS consent). Showcase hospitals (the ones a presenter signs in to) are given longer before staff act, so the
presenter can respond first.
"""

from __future__ import annotations

import logging
import random
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..appointments.models import Appointment
from ..core.config import get_settings
from ..core.rbac import Grant, Principal, Role
from ..core.security import utcnow
from ..doctors.models import DoctorAssignment, DutyShift
from ..hospitals.models import Hospital
from ..identity.models import RoleAssignment, User
from ..integrations.models import IntegrationClient
from ..matching import rules
from ..referrals.models import ReferralRequest
from ..resources import service as resources
from ..resources.models import ResourceInventory
from . import profiles as pf

log = logging.getLogger("prana.demo")

CADENCE_MIN = {"hmis": (5, 4), "api": (7, 5), "portal": (10, 12)}  # (base, spread) minutes between reports
# Leave a resource alone for a while after a person (e.g. a presenter signed in as the hospital admin) updated it.
# Shorter than the shortest freshness window (30 min), so figures never go stale because of the pause.
MANUAL_PAUSE = timedelta(minutes=15)


class _Ctx:
    def __init__(self, db: Session, now: datetime):
        self.db, self.now = db, now
        self.hospitals = {h.id: h for h in db.execute(select(Hospital).where(
            Hospital.is_synthetic.is_(True), Hospital.verification_status == "VERIFIED",
            Hospital.is_active.is_(True))).scalars()}
        self.facility = {hid: pf.BY_NAME.get(h.name) for hid, h in self.hospitals.items()}
        staff_rows = db.execute(select(RoleAssignment.hospital_id, RoleAssignment.user_id).join(
            User, User.id == RoleAssignment.user_id).where(
            RoleAssignment.hospital_id.in_(list(self.hospitals)), RoleAssignment.role == Role.HOSPITAL_STAFF.value,
            RoleAssignment.revoked_at.is_(None), User.is_synthetic.is_(True))).all()
        self.staff = {hid: uid for hid, uid in staff_rows}
        self.clients = {c.hospital_id: c for c in db.execute(select(IntegrationClient).where(
            IntegrationClient.hospital_id.in_(list(self.hospitals)), IntegrationClient.status == "ACTIVE")).scalars()}

    def staff_principal(self, hid) -> Principal | None:
        uid = self.staff.get(hid)
        return Principal(user_id=uid, grants=[Grant(Role.HOSPITAL_STAFF, hospital_id=hid)]) if uid else None

    def reporter(self, hid) -> tuple[str, Principal] | None:
        c = self.clients.get(hid)
        if c is not None:
            return ("HMIS_AGENT" if c.kind == "HMIS_AGENT" else "API"), Principal(
                user_id=None, kind="INTEGRATION", integration_client_id=c.id, integration_hospital_id=hid)
        p = self.staff_principal(hid)
        return ("PORTAL", p) if p else None


def _due(key: str, inv: ResourceInventory, style: str, now: datetime) -> bool:
    if inv.reported_at is None:
        return True
    base, spread = CADENCE_MIN.get(style, (10, 12))
    gap = base + spread * pf.unit("cadence", key, inv.resource_code, inv.version)
    return now - inv.reported_at >= timedelta(minutes=gap)


def report_availability(c: _Ctx, r: random.Random) -> int:
    db, now, n = c.db, c.now, 0
    rows = db.execute(select(ResourceInventory).where(
        ResourceInventory.hospital_id.in_(list(c.hospitals)))).scalars().all()
    for inv in rows:
        f = c.facility.get(inv.hospital_id)
        if f is None or f.style == "stale":
            continue
        who = c.reporter(inv.hospital_id)
        if who is None or not _due(f.key, inv, f.style, now):
            continue
        source, principal = who
        desk = c.staff_principal(inv.hospital_id)  # the synthetic staff user who also places bed holds
        simulated = {principal.actor_label, desk.actor_label if desk else None, "system"}
        if inv.reported_by not in simulated and inv.reported_at and now - inv.reported_at < MANUAL_PAUSE:
            continue  # a person updated this by hand: do not overwrite their figures for a while
        cap = inv.total_capacity - inv.out_of_service - inv.reserved
        occ = pf.next_occupied(f, inv.resource_code, min(inv.occupied, max(cap, 0)), max(cap, 0), now, r)
        try:
            resources.apply_update(db, principal, c.hospitals[inv.hospital_id], resources.CanonicalUpdate(
                resource_code=inv.resource_code, total_capacity=inv.total_capacity, occupied=occ,
                reserved=inv.reserved, out_of_service=inv.out_of_service, notes=inv.notes), source=source)
            n += 1
        except Exception:  # a concurrent edit or a constraint: skip this round
            db.rollback()
    for client in c.clients.values():
        client.last_used_at = client.last_success_at = now
    db.commit()
    return n


def _need_hospitals(c: _Ctx, need: rules.Need) -> list[Hospital]:
    from ..hospitals.models import HospitalService

    if not need.services:
        return list(c.hospitals.values())
    ids = {hid for (hid,) in c.db.execute(select(HospitalService.hospital_id).where(
        HospitalService.service_code == need.services[0], HospitalService.hospital_id.in_(list(c.hospitals))))}
    return [c.hospitals[i] for i in ids]


def new_request(c: _Ctx, r: random.Random) -> str | None:
    """A synthetic patient asks a hospital to receive them, through the real assessment and submit paths."""
    from ..patients.models import PatientProfile
    from ..referrals import service as referrals
    from ..triage import engines
    from ..triage import service as triage

    db = c.db
    busy = select(ReferralRequest.patient_user_id).where(ReferralRequest.status.in_(("SUBMITTED", "ACKNOWLEDGED")))
    pool = db.execute(select(User, PatientProfile).join(PatientProfile, PatientProfile.user_id == User.id).where(
        User.is_synthetic.is_(True), User.id.not_in(busy)).order_by(func.random()).limit(200)).all()
    if not pool:
        return None
    intake = r.choices(pf.SEED_INTAKES, [3 if i.get("severity", 5) >= 8 else 2 for i in pf.SEED_INTAKES])[0]
    user, profile = pf.pick_patient([tuple(p) for p in pool], intake, c.now.year, r)
    principal = Principal(user_id=user.id, grants=[Grant(Role.PATIENT)])
    engines.set_engine_for_tests(pf.ReplayEngine(intake["id"]))
    try:
        a, _ = triage.assess(db, principal, {
            "symptoms_text": intake["text"], "translation_en": intake.get("translation"),
            "input_mode": intake.get("mode", "TEXT"), "language": intake.get("language"),
            "duration": intake.get("duration"), "severity": intake.get("severity"), "age_years": intake.get("age"),
            "medical_history": intake.get("history")})
    finally:
        engines.set_engine_for_tests(None)
    need = rules.NEEDS.get(a.need_code or "GENERAL_CONSULTATION") or rules.NEEDS["GENERAL_CONSULTATION"]
    cands = _need_hospitals(c, need)
    if not cands:
        return None
    from ..geo.models import District

    home = db.get(District, profile.home_district_id) if profile.home_district_id else None
    weights = []
    for h in cands:
        f = c.facility.get(h.id)
        w = {"MEDICAL_COLLEGE": 6, "SUPER_SPECIALTY": 3, "MULTI_SPECIALTY": 3, "SUB_DISTRICT_HOSPITAL": 2}.get(
            h.hospital_type, 1)
        if home is not None and h.district_id == home.id:
            w *= 4
        if f is not None and f.key in pf.SHOWCASE:
            w *= 3
        weights.append(w)
    h = r.choices(cands, weights)[0]
    referrals.submit(db, principal, {
        "hospital_id": h.id, "specialty_code": need.specialty, "required_resources": list(need.resources),
        "required_services": list(need.services), "urgency": a.urgency, "patient_note": intake.get("note"),
        "contact_phone": user.phone, "share_consent": True, "assessment_id": a.id,
        "bed_hold_requested": bool(intake.get("hold")) and a.urgency != "ROUTINE"})
    return h.name


def _delays(key: str | None, referral: ReferralRequest) -> tuple[float, float]:
    showcase = key in pf.SHOWCASE
    u1, u2 = pf.unit("ack", referral.id), pf.unit("decide", referral.id)
    if referral.urgency == "EMERGENCY":
        return (8 + 4 * u1, 16 + 6 * u2) if showcase else (1 + 3 * u1, 4 + 6 * u2)
    return (10 + 10 * u1, 30 + 20 * u2) if showcase else (2 + 6 * u1, 8 + 20 * u2)


def answer_requests(c: _Ctx, r: random.Random) -> int:
    from ..referrals import service as referrals

    db, now, n = c.db, c.now, 0
    rows = db.execute(select(ReferralRequest).join(User, User.id == ReferralRequest.patient_user_id).where(
        ReferralRequest.status.in_(("SUBMITTED", "ACKNOWLEDGED")), User.is_synthetic.is_(True),
        ReferralRequest.hospital_id.in_(list(c.hospitals)), ReferralRequest.expires_at > now)).scalars().all()
    for ref in rows:
        h = c.hospitals[ref.hospital_id]
        f = c.facility.get(h.id)
        p = c.staff_principal(h.id)
        if p is None:
            continue
        ack_after, decide_after = _delays(f.key if f else None, ref)
        age = (now - ref.created_at).total_seconds() / 60
        try:
            if ref.status == "SUBMITTED" and age >= ack_after:
                referrals.acknowledge(db, p, h, ref.id)
                n += 1
            elif ref.status == "ACKNOWLEDGED" and age >= decide_after:
                n += _decide(c, r, h, ref, p)
        except Exception:
            db.rollback()
            log.debug("demo_answer_failed", exc_info=True)
    return n


def _decide(c: _Ctx, r: random.Random, h: Hospital, ref: ReferralRequest, p: Principal) -> int:
    from ..referrals import service as referrals

    db = c.db
    first = (ref.required_resources or [None])[0]
    inv = db.execute(select(ResourceInventory).where(ResourceInventory.hospital_id == h.id,
                                                     ResourceInventory.resource_code == first)).scalar_one_or_none() \
        if first else None
    full = inv is not None and inv.available <= 0
    if full or r.random() < 0.08:
        referrals.respond(db, p, h, ref.id, decision="DECLINED", decline_reason="NO_BED" if full else "NO_SPECIALIST",
                          note="All beds of this type are occupied right now. Please try the next hospital."
                          if full else "The specialist is not on duty at the moment; please try a medical college.")
        return 1
    hold = None
    if ref.bed_hold_requested:
        opts = [o for o in referrals.bed_options(db, h) if o["available"] > 0]
        hold = next((o["code"] for o in opts if o["code"] in (ref.required_resources or [])), None) or next(
            (o["code"] for o in opts if o["code"] in ("EMERGENCY_BED", "ICU_BED", "GENERAL_BED")), None)
    if r.random() < 0.4:
        referrals.hospital_action(db, p, h, ref.id, kind="CONTACTED",
                                  note="Called you to confirm your arrival time")
    referrals.respond(db, p, h, ref.id, decision="CONFIRMED", decline_reason=None, hold_resource_code=hold,
                      note=r.choice(["Come straight to the emergency entrance and show this reference.",
                                     "The team has been informed. Please bring your previous reports.",
                                     "We can receive you. Ask for the casualty medical officer."]))
    return 1


def arrivals(c: _Ctx) -> int:
    from ..referrals import service as referrals

    db, now, n = c.db, c.now, 0
    rows = db.execute(select(ReferralRequest).join(User, User.id == ReferralRequest.patient_user_id).where(
        ReferralRequest.held_resource_code.is_not(None), ReferralRequest.bed_hold_released_at.is_(None),
        User.is_synthetic.is_(True), ReferralRequest.hospital_id.in_(list(c.hospitals)))).scalars().all()
    for ref in rows:
        if now - ref.bed_held_at < timedelta(minutes=20 + 30 * pf.unit("arrive", ref.id)):
            continue
        p = c.staff_principal(ref.hospital_id)
        if p is None:
            continue
        try:
            referrals.release_hold(db, p, c.hospitals[ref.hospital_id], ref,
                                   "ARRIVED" if pf.unit("arrived", ref.id) < 0.88 else "NO_SHOW")
            n += 1
        except Exception:
            db.rollback()
    return n


def rosters(c: _Ctx) -> int:
    """Confirm shifts as they start; keep at least a week of roster ahead."""
    db, now, n = c.db, c.now, 0
    for s in db.execute(select(DutyShift).where(
            DutyShift.hospital_id.in_(list(c.hospitals)), DutyShift.status == "SCHEDULED",
            DutyShift.kind != "LEAVE", DutyShift.starts_at <= now + timedelta(minutes=20),
            DutyShift.ends_at > now)).scalars():
        uid = c.staff.get(s.hospital_id)
        if uid:
            s.status, s.confirmed_at, s.confirmed_by = "CONFIRMED", now, uid
            n += 1
    horizon = now + timedelta(days=7)
    for hid in c.hospitals:
        f = c.facility.get(hid)
        last = db.execute(select(func.max(DutyShift.starts_at)).where(DutyShift.hospital_id == hid)).scalar_one()
        if f is None or last is None or last >= horizon:
            continue
        day = last.astimezone(pf.IST).date() + timedelta(days=1)
        assignments = db.execute(select(DoctorAssignment).where(DoctorAssignment.hospital_id == hid,
                                                                DoctorAssignment.is_active.is_(True))).scalars().all()
        by_dept: dict[Any, list[DoctorAssignment]] = {}
        for a in assignments:
            by_dept.setdefault(a.department_id, []).append(a)
        for dept_id, team in by_dept.items():
            team.sort(key=lambda a: str(a.doctor_id))
            from ..hospitals.models import Department

            spec = db.get(Department, dept_id).specialty_code if dept_id else "GENERAL_MEDICINE"
            for idx, a in enumerate(team):
                for kind, start, end in pf.shifts_for_day(str(a.doctor_id), spec, idx, len(team), day):
                    db.add(DutyShift(hospital_id=hid, doctor_id=a.doctor_id, department_id=dept_id, kind=kind,
                                     starts_at=start, ends_at=end, status="SCHEDULED", source="PORTAL"))
                    n += 1
    db.commit()
    return n


def opd_queue(c: _Ctx) -> int:
    from ..appointments.service import today_ist

    db, now, n = c.db, c.now, 0
    now_ist = now.astimezone(pf.IST)
    rows = db.execute(select(Appointment).join(User, User.id == Appointment.patient_user_id).where(
        Appointment.visit_date == today_ist(), Appointment.status.in_(("CONFIRMED", "CHECKED_IN")),
        Appointment.hospital_id.in_(list(c.hospitals)), User.is_synthetic.is_(True),
        Appointment.scheduled_time.is_not(None))).scalars().all()
    for a in rows:
        f = c.facility.get(a.hospital_id)
        lag = 25 if f is not None and f.key in pf.SHOWCASE else 0
        hh, mm = map(int, a.scheduled_time.split(":"))
        slot = now_ist.replace(hour=hh, minute=mm, second=0, microsecond=0)
        if a.status == "CONFIRMED" and now_ist >= slot + timedelta(minutes=lag - 10):
            a.status = "CHECKED_IN"
            n += 1
        elif a.status == "CHECKED_IN" and now_ist >= slot + timedelta(minutes=lag + 25):
            a.status = "COMPLETED" if pf.unit("noshow", a.id) > 0.04 else "NO_SHOW"
            n += 1
    db.commit()
    return n


def tick(db: Session, state: dict[str, Any]) -> dict[str, int]:
    """One simulation step. ``state`` persists between ticks (timers)."""
    s = get_settings()
    if s.is_production_like:
        return {}
    now = utcnow()
    r = random.Random()  # noqa: S311  (simulation, not security)
    c = _Ctx(db, now)
    if not c.hospitals:
        return {}
    out = {"reports": report_availability(c, r)}
    last = state.get("last_request_at")
    rate = max(0.0, s.demo_simulation_requests_per_hour)
    if rate and (last is None or (now - last).total_seconds() >= 3600 / rate * r.uniform(0.5, 1.5)):
        state["last_request_at"] = now
        try:
            out["new_request"] = 1 if new_request(c, r) else 0
        except Exception:
            db.rollback()
            log.warning("demo_new_request_failed", exc_info=True)
    out["answered"] = answer_requests(c, r)
    out["arrivals"] = arrivals(c)
    if (now - state.get("last_roster_at", now - timedelta(hours=1))) >= timedelta(minutes=5):
        state["last_roster_at"] = now
        out["roster"] = rosters(c)
        out["opd"] = opd_queue(c)
    return out
