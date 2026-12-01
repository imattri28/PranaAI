"""Seed a realistic SYNTHETIC network: ``python -m prana.cli seed-demo [--fresh]``.

What it creates (all flagged ``is_synthetic``; refused in staging/production):
* about 50 fictional hospitals across all 20 districts, with departments, services, doctors and duty rosters;
* current bed/equipment figures through the real update pipeline, plus 8 days of hourly capacity history and a week
  of update events (portal, HMIS agent and REST API sources, including a few rejected and duplicate events);
* patients, symptom intakes (real recorded model output replayed through the real triage rules), patient requests
  across their whole lifecycle, bed holds, OPD visits with tokens, family contacts and notifications;
* authority and platform accounts, and hospital applications waiting for review.

The live simulator (``prana.demo.simulate``) keeps it moving afterwards.
"""

from __future__ import annotations

import hashlib
import math
import secrets
import uuid
from collections import defaultdict
from collections.abc import Callable
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import delete, func, insert, select, text, update
from sqlalchemy.orm import Session

from ..core.rbac import Grant, Principal, Role
from ..core.security import hash_password, utcnow
from ..directory.models import DirectoryFacility
from ..geo.models import District
from ..hospitals import schemas
from ..hospitals import service as hospitals
from ..hospitals.models import Department, Hospital, HospitalService, HospitalVerification
from ..identity.models import RoleAssignment, User
from ..integrations.models import IntegrationClient
from ..matching import rules
from ..notifications.models import Notification
from ..patients.models import ConsentRecord, PatientProfile
from ..patients.service import POLICY_VERSION
from ..resources import service as resources
from ..resources.models import ResourceEvent, ResourceInventory, ResourceSnapshot, ResourceType
from ..triage import engines
from ..triage import service as triage
from . import catalogue as cat
from . import profiles as pf
from .catalogue import FACILITIES, Facility

DOMAIN = "prana.example"
SNAPSHOT_DAYS = 8
REQUEST_DAYS = 14          # history of patient requests
VISIT_DAYS = (-6, 4)       # OPD visits from 6 days ago to 3 days ahead
ROSTER_DAYS = (-3, 11)     # duty shifts from 3 days ago to 10 days ahead
EVENT_DAYS = {"portal": 7, "stale": 7, "hmis": 3, "api": 3}
CADENCE_MIN = {"hmis": 15, "api": 20, "portal": 55, "stale": 55}
SIZE_WEIGHT = {"MEDICAL_COLLEGE": 7, "SUPER_SPECIALTY": 4, "MULTI_SPECIALTY": 3, "SUB_DISTRICT_HOSPITAL": 2,
               "COMMUNITY_HEALTH_CENTRE": 1, "PRIMARY_HEALTH_CENTRE": 0.4}
DISTRICT_POPULATION = {"JK-JMU": 15, "JK-SGR": 13, "JK-BRM": 9, "JK-ANT": 8, "JK-KPW": 7, "JK-BDG": 6, "JK-RJR": 6,
                       "JK-KTH": 6, "JK-PLW": 5, "JK-UDH": 5, "JK-PNC": 4, "JK-KLG": 4, "JK-DDA": 3, "JK-RSI": 3,
                       "JK-SMB": 3, "JK-SPN": 3, "JK-GBL": 3, "JK-BDP": 3, "JK-KTW": 2, "JK-RMB": 2}
KASHMIR = {"JK-SGR", "JK-GBL", "JK-BDG", "JK-ANT", "JK-KLG", "JK-SPN", "JK-PLW", "JK-BRM", "JK-KPW", "JK-BDP"}
_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
HOURLY_WEIGHT = [1, 1, 1, 1, 1, 2, 3, 5, 7, 8, 8, 7, 6, 6, 6, 6, 7, 8, 8, 7, 5, 4, 3, 2]  # requests by IST hour


class SeedRefused(RuntimeError):
    pass


def ist_day(dt: datetime) -> date:
    return dt.astimezone(pf.IST).date()


def _ref(prefix: str, r) -> str:
    return prefix + "-" + "".join(r.choice(_ALPHABET) for _ in range(6))


def _haversine_km(lat1, lon1, lat2, lon2) -> float:
    p = math.pi / 180
    a = (math.sin((lat2 - lat1) * p / 2) ** 2
         + math.cos(lat1 * p) * math.cos(lat2 * p) * math.sin((lon2 - lon1) * p / 2) ** 2)
    return 12742 * math.asin(math.sqrt(a))


def person(r, district: str, gender: str | None = None) -> tuple[str, str]:
    gender = gender or r.choice(("MALE", "FEMALE"))
    if district in KASHMIR:
        first = r.choice(cat.KASHMIR_FIRST_M if gender == "MALE" else cat.KASHMIR_FIRST_F)
        last = r.choice(cat.KASHMIR_LAST)
    else:
        first = r.choice(cat.JAMMU_FIRST_M if gender == "MALE" else cat.JAMMU_FIRST_F)
        last = r.choice(cat.JAMMU_LAST)
    return f"{first} {last}", gender


def phone_for(f: Facility, n: int) -> str:
    # Subscriber numbers never start with 0 in India, so these cannot reach a real line.
    digits = 10 - 2 - len(f.std)
    return f"+91{f.std}0{n:0{digits - 1}d}"


# ------------------------------------------------------------------------------------------------ wipe
def wipe(db: Session) -> None:
    """Remove all operational data (users, hospitals and everything hanging off them) before a fresh seed.

    Refuses when any real (non-synthetic) hospital or staff account exists. Catalogues, districts, the OpenStreetMap
    directory and the append-only audit log are kept.
    """
    if db.execute(select(Hospital.id).where(Hospital.is_synthetic.is_(False))).first():
        raise SeedRefused("a real (non-synthetic) hospital exists; refusing to wipe")
    staff = (select(User.id).join(RoleAssignment, RoleAssignment.user_id == User.id)
             .where(User.is_synthetic.is_(False), RoleAssignment.role != Role.PATIENT.value))
    if db.execute(staff).first():
        raise SeedRefused("a real (non-synthetic) staff or authority account exists; refusing to wipe")
    db.execute(update(DirectoryFacility).values(linked_hospital_id=None))
    db.execute(text(
        "TRUNCATE appointments, family_contacts, referral_events, referral_requests, consent_records, notifications, "
        "symptom_assessments, patient_profiles, refresh_tokens, user_identities, otp_challenges, role_assignments, "
        "duty_shifts, doctor_assignments, departments, doctors, hospital_services, hospital_verifications, "
        "freshness_policies, import_batches, integration_clients, resource_events, resource_inventory, "
        "resource_snapshots, outbox_events, idempotency_records"))
    db.execute(delete(Hospital))
    db.execute(delete(User))
    db.commit()


# ------------------------------------------------------------------------------------------------ seed
class Seeder:
    def __init__(self, db: Session, *, password: str, now: datetime | None = None, patients: int = 420,
                 log: Callable[[str], None] = print):
        self.db, self.log = db, log
        self.now = now or utcnow()
        self.r = pf.rng_for("seed", ist_day(self.now))
        self.password_hash = hash_password(password)
        self.n_patients = patients
        self.hospitals: dict[str, Hospital] = {}
        self.admin: dict[str, User] = {}
        self.staff: dict[str, User] = {}
        self.integration: dict[str, IntegrationClient] = {}
        self.services: dict[str, list[str]] = {}
        self.departments: dict[str, dict[str, uuid.UUID]] = {}
        self.inv: dict[str, dict[str, int]] = {}
        self.districts: dict[str, District] = {}
        self.centroids: dict[str, tuple[float, float]] = {}
        self.patients: list[tuple[User, PatientProfile, str]] = []
        self.consents: dict[tuple[uuid.UUID, uuid.UUID], uuid.UUID] = {}
        self.last_report: dict[str, datetime] = {}
        self.counts: dict[str, int] = defaultdict(int)

    # -- helpers
    def user(self, email: str | None, name: str, role: Role, *, phone: str | None = None,
             created_days_ago: float = 120, **scope) -> User:
        created = self.now - timedelta(days=created_days_ago)
        u = User(email=email, phone=phone, full_name=name, password_hash=self.password_hash if email else None,
                 status="ACTIVE", is_synthetic=True, email_verified_at=created if email else None,
                 phone_verified_at=created if phone else None, created_at=created,
                 last_login_at=self.now - timedelta(hours=self.r.uniform(1, 60)))
        self.db.add(u)
        self.db.flush()
        self.db.add(RoleAssignment(user_id=u.id, role=role.value, created_at=created, **scope))
        return u

    def staff_principal(self, key: str) -> Principal:
        h = self.hospitals[key]
        return Principal(user_id=self.staff[key].id, grants=[Grant(Role.HOSPITAL_STAFF, hospital_id=h.id)])

    def source_principal(self, key: str) -> tuple[str, Principal]:
        client = self.integration.get(key)
        if client is not None:
            return ("HMIS_AGENT" if client.kind == "HMIS_AGENT" else "API"), Principal(
                user_id=None, kind="INTEGRATION", integration_client_id=client.id,
                integration_hospital_id=self.hospitals[key].id)
        return "PORTAL", self.staff_principal(key)

    # -- steps
    def run(self) -> dict[str, Any]:
        db = self.db
        if db.execute(select(Hospital.id).where(Hospital.is_synthetic.is_(True))).first():
            raise SeedRefused("synthetic data already present (use --fresh to replace it)")
        for d in db.execute(select(District)).scalars():
            self.districts[d.code] = d
        for code, lat, lon in db.execute(select(District.code, func.ST_Y(func.Geometry(District.centroid)),
                                                func.ST_X(func.Geometry(District.centroid)))):
            if lat is not None:
                self.centroids[code] = (lat, lon)
        self.accounts()
        self.facilities()
        self.integrations()
        self.people_and_rosters()
        self.capacity()
        self.patient_accounts()
        self.requests()
        self.visits()
        self.applications()
        db.commit()
        self.live_holds()
        return dict(self.counts)

    def accounts(self) -> None:
        self.ops = self.user(f"ops@{DOMAIN}", "Platform Operations", Role.PLATFORM_ADMIN, created_days_ago=240)
        self.user(f"state@{DOMAIN}", "Rashid Ahmad Wani", Role.STATE_AUTHORITY, state_code="JK", created_days_ago=200)
        self.user(f"jammu.district@{DOMAIN}", "Meenakshi Sharma", Role.DISTRICT_AUTHORITY,
                  district_id=self.districts["JK-JMU"].id, created_days_ago=190)
        self.user(f"srinagar.district@{DOMAIN}", "Tariq Hussain Mir", Role.DISTRICT_AUTHORITY,
                  district_id=self.districts["JK-SGR"].id, created_days_ago=185)
        self.counts["authority_accounts"] = 3
        self.db.flush()

    def facilities(self) -> None:
        db, ops = self.db, Principal(user_id=self.ops.id, grants=[Grant(Role.PLATFORM_ADMIN)])
        for i, f in enumerate(FACILITIES):
            is_24x7 = f.type not in ("PRIMARY_HEALTH_CENTRE",) or "pilgrim" in f.focus
            hours = None if is_24x7 else {d: [("09:00", "17:00")] for d in ("mon", "tue", "wed", "thu", "fri", "sat")}
            h = hospitals.create_hospital(db, schemas.HospitalCreate(
                name=f.name, hospital_type=f.type, ownership=f.ownership, address_line=f.street, city=f.town,
                pincode=f.pincode, district_code=f.district, location=schemas.Point(lat=f.lat, lon=f.lon),
                phone=phone_for(f, 1000 + i * 7), emergency_phone=phone_for(f, 1100 + i * 7), is_24x7=is_24x7,
                operating_hours=hours, registration_number=f"JK/CEA/{2019 + i % 6}/{4100 + i * 13}"),
                actor=ops, status="VERIFIED", is_synthetic=True)
            onboarded = self.now - timedelta(days=30 + pf.unit("onboard", f.key) * 200)
            h.created_at, h.verified_at, h.verified_by = onboarded - timedelta(days=4), onboarded, self.ops.id
            if f.key == "jhelum-valley":
                h.publication = {"availability_detail": "status_only"}
            if f.key == "karewa":
                h.publication = {"roster": "specialties_only"}
            self.hospitals[f.key] = h
            region = f.district
            admin_name, _ = person(pf.rng_for("admin", f.key), region)
            staff_name, _ = person(pf.rng_for("staff", f.key), region)
            self.admin[f.key] = self.user(f"{f.key}@{DOMAIN}", admin_name, Role.HOSPITAL_ADMIN, hospital_id=h.id,
                                          created_days_ago=(self.now - onboarded).days)
            self.staff[f.key] = self.user(f"{f.key}.desk@{DOMAIN}", staff_name, Role.HOSPITAL_STAFF,
                                          hospital_id=h.id, created_days_ago=(self.now - onboarded).days - 1)
            inv = pf.inventory(f)
            self.inv[f.key] = inv
            svc = pf.services(f, inv)
            self.services[f.key] = svc
            for code in svc:
                status, note = pf.SERVICE_NOTES.get((f.key, code), ("AVAILABLE", None))
                db.add(HospitalService(hospital_id=h.id, service_code=code, status=status, notes=note,
                                       is_24x7=is_24x7 and code not in ("OUTPATIENT", "DIALYSIS", "CARDIAC_CATH"),
                                       source="PORTAL", reported_by=f"user:{self.admin[f.key].id}",
                                       reported_at=self.now - timedelta(hours=2 + pf.unit("svc", f.key, code) * 70)))
            depts: dict[str, uuid.UUID] = {}
            for spec in pf.departments(f, svc):
                d = Department(id=uuid.uuid4(), hospital_id=h.id, specialty_code=spec,
                               name=cat.DEPARTMENT_NAMES[spec])
                db.add(d)  # ids are assigned here, so no flush per row (fewer round trips)
                depts[spec] = d.id
            self.departments[f.key] = depts
            self.counts["hospitals"] += 1
        db.flush()

    def integrations(self) -> None:
        for f in FACILITIES:
            if f.style not in ("hmis", "api"):
                continue
            kind = "HMIS_AGENT" if f.style == "hmis" else "REST_API"
            c = IntegrationClient(
                hospital_id=self.hospitals[f.key].id, kind=kind, status="ACTIVE",
                name="HMIS bridge (Prana agent)" if kind == "HMIS_AGENT" else "Bed board API",
                vendor="In-house HMIS" if kind == "HMIS_AGENT" else "Ward bed-board system",
                key_prefix="pk_" + secrets.token_hex(4), key_hash=hashlib.sha256(secrets.token_bytes(32)).hexdigest(),
                scopes=["resources:write", "resources:read"],
                expected_interval_minutes=10 if kind == "HMIS_AGENT" else 15,
                created_by=self.admin[f.key].id, created_at=self.hospitals[f.key].verified_at + timedelta(days=3),
                last_used_at=self.now - timedelta(minutes=2), last_success_at=self.now - timedelta(minutes=2))
            self.db.add(c)
            self.db.flush()
            self.integration[f.key] = c
            self.counts["integrations"] += 1

    def people_and_rosters(self) -> None:
        from ..doctors.models import Doctor, DoctorAssignment, DutyShift

        db = self.db
        reg_seq = 21000
        today = ist_day(self.now)
        shift_rows: list[dict[str, Any]] = []
        for f in FACILITIES:
            h = self.hospitals[f.key]
            for spec, dept_id in self.departments[f.key].items():
                team = pf.doctors_per_department(f, spec)
                for idx in range(team):
                    rr = pf.rng_for("doctor", f.key, spec, idx)
                    name, _ = person(rr, f.district)
                    reg_seq += 1 + rr.randint(0, 40)
                    doc = Doctor(id=uuid.uuid4(), full_name=f"Dr. {name}", registration_number=f"JKMC-{reg_seq}",
                                 registration_council="J&K Medical Council", specialty_code=spec,
                                 qualification=cat.QUALIFICATIONS.get(spec), verification_status="VERIFIED"
                                 if rr.random() < 0.88 else "PENDING", created_by_hospital_id=h.id,
                                 is_synthetic=True, created_at=h.verified_at + timedelta(days=rr.uniform(1, 20)))
                    db.add(doc)
                    senior = idx == 0
                    db.add(DoctorAssignment(doctor_id=doc.id, hospital_id=h.id, department_id=dept_id,
                                            designation=rr.choice(cat.DESIGNATIONS_SENIOR if senior
                                                                  else cat.DESIGNATIONS_JUNIOR),
                                            start_date=(h.verified_at - timedelta(days=rr.randint(100, 2500))).date()))
                    self.counts["doctors"] += 1
                    doctor_key = f"{f.key}:{spec}:{idx}"
                    for offset in range(*ROSTER_DAYS):
                        day = today + timedelta(days=offset)
                        for kind, start, end in pf.shifts_for_day(doctor_key, spec, idx, team, day):
                            confirmed = start <= self.now + timedelta(minutes=30) and kind != "LEAVE"
                            shift_rows.append(dict(
                                id=uuid.uuid4(), hospital_id=h.id, doctor_id=doc.id, department_id=dept_id, kind=kind,
                                starts_at=start, ends_at=end, status="CONFIRMED" if confirmed else "SCHEDULED",
                                source="PORTAL", confirmed_by=self.staff[f.key].id if confirmed else None,
                                confirmed_at=(start - timedelta(minutes=10)) if confirmed else None,
                                created_at=start - timedelta(days=7), updated_at=start - timedelta(days=7)))
        db.flush()  # doctors and assignments first: the bulk insert below does not autoflush
        for i in range(0, len(shift_rows), 5000):
            db.execute(insert(DutyShift), shift_rows[i:i + 5000])
        self.counts["duty_shifts"] = len(shift_rows)
        db.flush()

    def capacity(self) -> None:
        """History first (snapshots + events written directly), then the current figures through apply_update."""
        db, now = self.db, self.now
        hour0 = now.replace(minute=0, second=0, microsecond=0)
        n_hours = SNAPSHOT_DAYS * 24 + 1
        rtypes = {rt.code: rt for rt in db.execute(select(ResourceType)).scalars()}
        snap_rows: list[dict[str, Any]] = []
        event_rows: list[dict[str, Any]] = []
        finals: list[tuple[str, str, int, int, datetime]] = []
        for f in FACILITIES:
            h = self.hospitals[f.key]
            source, principal = self.source_principal(f.key)
            source_ref = principal.actor_label
            if f.style == "stale":  # stopped reporting a few hours ago
                last_report = now - timedelta(hours=4, minutes=int(pf.unit("stale", f.key) * 150))
            else:
                lag = {"hmis": (2, 5), "api": (4, 8), "portal": (6, 16)}[f.style]
                last_report = now - timedelta(minutes=lag[0] + pf.unit("fresh", f.key) * lag[1])
            for code, total in self.inv[f.key].items():
                oos = pf.out_of_service(f, code, total)
                cap = total - oos
                walk = pf.rng_for("walk", f.key, code)
                occ = round(pf.target_occupied(f, code, cap, hour0 - timedelta(hours=n_hours)))
                hourly: list[tuple[datetime, int]] = []
                for k in range(n_hours):
                    t = hour0 - timedelta(hours=n_hours - 1 - k)
                    occ = pf.next_occupied(f, code, occ, cap, t, walk)
                    hourly.append((t, occ))
                threshold = rtypes[code].default_freshness_minutes
                for t, o in hourly:
                    stale = f.style == "stale" and t - last_report > timedelta(minutes=threshold)
                    snap_rows.append(dict(bucket=t, hospital_id=h.id, resource_code=code, district_id=h.district_id,
                                          total_capacity=total, operational_capacity=cap, occupied=o,
                                          available=cap - o, is_stale=stale))
                # Update events over the last few days at this facility's reporting cadence.
                cadence = CADENCE_MIN[f.style]
                t = now - timedelta(days=EVENT_DAYS[f.style])
                version, prev_occ = 0, hourly[-(EVENT_DAYS[f.style] * 24) - 1][1]
                prev_at: datetime | None = None
                while t < last_report - timedelta(minutes=cadence * 0.5):
                    hour_ist = t.astimezone(pf.IST).hour
                    night = f.style in ("portal", "stale") and (hour_ist >= 23 or hour_ist < 7)
                    step = cadence * (3 if night else 1) * walk.uniform(0.7, 1.3)
                    t += timedelta(minutes=step)
                    if t >= last_report:
                        break
                    idx = min(n_hours - 1, max(0, int((t - hourly[0][0]).total_seconds() // 3600)))
                    o = max(0, min(cap, hourly[idx][1] + (walk.choice((-1, 0, 0, 1)) if cap > 6 else 0)))
                    version += 1
                    payload = {"total_capacity": total, "out_of_service": oos, "occupied": o, "reserved": 0,
                               "notes": None, "available": None}
                    previous = {"total_capacity": total, "out_of_service": oos, "occupied": prev_occ, "reserved": 0,
                                "version": version - 1, "reported_at": prev_at.isoformat() if prev_at else None}
                    received = t + timedelta(seconds=walk.uniform(1, 40))
                    event_rows.append(dict(id=uuid.uuid4(), hospital_id=h.id, resource_code=code, source=source,
                                           source_ref=source_ref, status="APPLIED", payload=payload, previous=previous,
                                           resulting_version=version, source_timestamp=t, received_at=received,
                                           external_event_id=f"hmis-{secrets.token_hex(6)}" if source != "PORTAL"
                                           else None))
                    if source == "API" and walk.random() < 0.01:  # an occasional bad payload from the bed board
                        bad = dict(payload, occupied=cap + 2)
                        event_rows.append(dict(id=uuid.uuid4(), hospital_id=h.id, resource_code=code, source=source,
                                               source_ref=source_ref, status="REJECTED", payload=bad, previous=None,
                                               resulting_version=None, source_timestamp=t,
                                               error_code="RESOURCE_CONSTRAINT",
                                               error_message=f"occupied + reserved + out_of_service ({cap + 2 + oos}) "
                                                             f"exceeds total ({total})", received_at=received,
                                               external_event_id=None))
                    if source == "HMIS_AGENT" and walk.random() < 0.004:  # agent retry after a timeout
                        event_rows.append(dict(event_rows[-1], id=uuid.uuid4(), status="DUPLICATE",
                                               received_at=received + timedelta(seconds=30)))
                    prev_occ, prev_at = o, t
                # The row as it stood before the latest report; the latest report goes through apply_update below.
                db.add(ResourceInventory(hospital_id=h.id, resource_code=code, total_capacity=total,
                                         out_of_service=oos, occupied=prev_occ, reserved=0, version=version,
                                         reported_at=prev_at, received_at=prev_at, source=source,
                                         reported_by=source_ref))
                final_occ = pf.next_occupied(f, code, hourly[-1][1], cap, last_report, walk)
                finals.append((f.key, code, total, oos, final_occ))
                self.counts["resources_tracked"] += 1
            self.last_report[f.key] = last_report
        for i in range(0, len(snap_rows), 5000):
            db.execute(insert(ResourceSnapshot), snap_rows[i:i + 5000])
        for i in range(0, len(event_rows), 5000):
            db.execute(insert(ResourceEvent), event_rows[i:i + 5000])
        self.counts["capacity_snapshots"] = len(snap_rows)
        self.counts["update_events"] = len(event_rows)
        db.flush()
        for key, code, total, oos, occ in finals:
            source, principal = self.source_principal(key)
            note = pf.EQUIPMENT_DOWN.get((key, code))
            resources.apply_update(db, principal, self.hospitals[key], resources.CanonicalUpdate(
                resource_code=code, total_capacity=total, occupied=occ, reserved=0, out_of_service=oos,
                source_timestamp=self.last_report[key], notes=note), source=source, commit=False)
        db.flush()

    def patient_accounts(self) -> None:
        db = self.db
        districts = list(DISTRICT_POPULATION)
        weights = [DISTRICT_POPULATION[d] for d in districts]
        seen_phones: set[str] = set()
        for i in range(self.n_patients):
            rr = pf.rng_for("patient", i)
            district = rr.choices(districts, weights)[0]
            name, gender = person(rr, district)
            phone = "+9190" + f"{rr.randint(0, 99_999_999):08d}"
            while phone in seen_phones:
                phone = "+9190" + f"{rr.randint(0, 99_999_999):08d}"
            seen_phones.add(phone)
            created_days = rr.uniform(9, 260)
            u = self.user(None, name, Role.PATIENT, phone=phone, created_days_ago=created_days)
            lang = "ur" if district in KASHMIR and rr.random() < 0.35 else ("hi" if rr.random() < 0.45 else "en")
            p = PatientProfile(user_id=u.id, full_name=name, year_of_birth=self.now.year - rr.randint(19, 78),
                               gender=gender, preferred_language=lang, home_district_id=self.districts[district].id)
            db.add(p)
            granted = self.now - timedelta(days=created_days)
            for purpose in ("TERMS_OF_SERVICE", "LOCATION_FOR_SEARCH"):
                db.add(ConsentRecord(user_id=u.id, purpose=purpose, policy_version=POLICY_VERSION, granted_at=granted))
            self.patients.append((u, p, district))
            if rr.random() < 0.3:
                from ..appointments.models import FamilyContact

                for j in range(1 + (rr.random() < 0.3)):
                    rel = rr.choice(cat.FAMILY_RELATIONS)
                    fname, _ = person(rr, district)
                    db.add(FamilyContact(patient_user_id=u.id, name=fname, relation=rel,
                                         phone="+9190" + f"{rr.randint(0, 99_999_999):08d}",
                                         created_at=granted + timedelta(hours=1 + j)))
                    self.counts["family_contacts"] += 1
        db.flush()
        self.counts["patients"] = self.n_patients

    def consent(self, user: User, h: Hospital, at: datetime) -> uuid.UUID:
        key = (user.id, h.id)
        if key not in self.consents:
            c = ConsentRecord(user_id=user.id, purpose="SHARE_WITH_HOSPITAL", policy_version=POLICY_VERSION,
                              recipient_hospital_id=h.id, granted_at=at)
            self.db.add(c)
            self.db.flush()
            self.consents[key] = c.id
        return self.consents[key]

    def choose_hospital(self, need: rules.Need, district: str, rr) -> Facility | None:
        lat, lon = self.centroids.get(district, (33.5, 75.0))
        cands, weights = [], []
        for f in FACILITIES:
            svc = self.services[f.key]
            if need.services and need.services[0] not in svc:
                continue
            no_ed = "EMERGENCY_DEPARTMENT" not in svc and need.services[0] != "NEONATAL_CARE"
            if need.urgency == "EMERGENCY" and no_ed:
                continue
            d = _haversine_km(lat, lon, f.lat, f.lon)
            w = SIZE_WEIGHT[f.type] * math.exp(-d / 45) * (2.2 if f.key in pf.SHOWCASE else 1.0)
            if w > 0:
                cands.append(f)
                weights.append(w)
        return rr.choices(cands, weights)[0] if cands else None

    def assess(self, user: User, intake: dict[str, Any], at: datetime):
        engines.set_engine_for_tests(pf.ReplayEngine(intake["id"]))
        try:
            a, _ = triage.assess(self.db, Principal(user_id=user.id, grants=[Grant(Role.PATIENT)]), {
                "symptoms_text": intake["text"], "translation_en": intake.get("translation"),
                "input_mode": intake.get("mode", "TEXT"), "language": intake.get("language"),
                "duration": intake.get("duration"), "severity": intake.get("severity"),
                "age_years": intake.get("age"), "medical_history": intake.get("history")})
        finally:
            engines.set_engine_for_tests(None)
        a.created_at = at
        return a

    def requests(self) -> None:
        """Two weeks of patient requests across the whole lifecycle, plus a handful still open right now."""
        from ..referrals.models import ReferralEvent, ReferralRequest

        db, now = self.db, self.now
        intakes = pf.SEED_INTAKES
        rr = pf.rng_for("requests", ist_day(now))
        # (age of the request in minutes) for every request: ~34 a day, busier in the day and evening.
        times: list[float] = []
        for day in range(REQUEST_DAYS):
            for _ in range(int(rr.uniform(28, 40))):
                hour = rr.choices(range(24), HOURLY_WEIGHT)[0]
                at = (now.astimezone(pf.IST).replace(hour=hour, minute=rr.randint(0, 59))
                      - timedelta(days=day)).astimezone(now.tzinfo)
                if at < now - timedelta(minutes=150):
                    times.append((now - at).total_seconds() / 60)
        open_now = [3, 6, 9, 14, 18, 24, 35, 48, 70, 95]  # minutes ago, still waiting for the hospital
        busy: set[uuid.UUID] = set()
        for age in sorted(times, reverse=True) + open_now:
            created = now - timedelta(minutes=age)
            intake = rr.choice(intakes)
            if age < 120 and intake.get("severity", 5) >= 8 and age > 25:
                intake = rr.choice([i for i in intakes if i.get("severity", 5) < 8])  # emergencies expire in 30 min
            user, profile, district = pf.pick_patient(self.patients, intake, now.year, rr,
                                                      exclude=busy if age in open_now else frozenset())
            if age in open_now:
                busy.add(user.id)
            a = self.assess(user, intake, created - timedelta(minutes=rr.uniform(1, 4)))
            need = rules.NEEDS.get(a.need_code or "GENERAL_CONSULTATION") or rules.NEEDS["GENERAL_CONSULTATION"]
            f = self.choose_hospital(need, district, rr)
            if age in open_now and f is not None and age in (3, 9, 18, 35, 70):
                f = pf.BY_KEY["tims" if district not in KASHMIR else "cims"]
            if f is None:
                continue
            h = self.hospitals[f.key]
            staff = self.staff[f.key]
            urgency = a.urgency
            expiry = timedelta(minutes=30 if urgency == "EMERGENCY" else 120)
            hold_req = bool(intake.get("hold")) and urgency != "ROUTINE"
            r = ReferralRequest(
                reference=_ref("PR", rr), patient_user_id=user.id, hospital_id=h.id, specialty_code=need.specialty,
                required_resources=list(need.resources), required_services=list(need.services), urgency=urgency,
                patient_note=intake.get("note"), contact_phone=user.phone,
                consent_id=self.consent(user, h, created), status="SUBMITTED", expires_at=created + expiry,
                assessment_id=a.id, bed_hold_requested=hold_req, created_at=created, updated_at=created)
            db.add(r)
            db.flush()
            events = [ReferralEvent(referral_id=r.id, from_status=None, to_status="SUBMITTED",
                                    actor=f"user:{user.id}", occurred_at=created)]
            staff_actor = f"user:{staff.id}"
            if age in open_now:
                if age >= 9:
                    r.status, r.acknowledged_at = "ACKNOWLEDGED", created + timedelta(minutes=rr.uniform(1, 5))
                    events.append(ReferralEvent(referral_id=r.id, from_status="SUBMITTED", to_status="ACKNOWLEDGED",
                                                actor=staff_actor, occurred_at=r.acknowledged_at))
                    if age >= 24 and rr.random() < 0.6:
                        events.append(ReferralEvent(referral_id=r.id, from_status="ACKNOWLEDGED",
                                                    to_status="ACKNOWLEDGED", kind="CONTACTED", actor=staff_actor,
                                                    note="Called the patient to confirm the arrival time",
                                                    occurred_at=r.acknowledged_at + timedelta(minutes=4)))
                self.counts["requests_open"] += 1
            else:
                self._close(r, events, rr, f, urgency, need, staff_actor)
            for e in events:
                db.add(e)
            self.counts["requests"] += 1
            if age < 48 * 60 and r.status in ("CONFIRMED", "DECLINED", "EXPIRED"):
                self._notify_patient(r, h)
        db.flush()

    def _close(self, r, events, rr, f: Facility, urgency: str, need: rules.Need, staff_actor: str) -> None:
        from ..referrals.models import ReferralEvent

        created = r.created_at
        ack = created + timedelta(minutes=rr.uniform(1, 9) if urgency == "EMERGENCY" else rr.uniform(3, 30))
        roll = rr.random()
        if roll < 0.04:  # patient cancelled (went elsewhere / felt better)
            r.status = "CANCELLED"
            events.append(ReferralEvent(referral_id=r.id, from_status="SUBMITTED", to_status="CANCELLED",
                                        actor=f"user:{r.patient_user_id}",
                                        occurred_at=created + timedelta(minutes=rr.uniform(5, 25))))
            return
        if roll < 0.08:  # nobody answered in time
            r.status = "EXPIRED"
            events.append(ReferralEvent(referral_id=r.id, from_status="SUBMITTED", to_status="EXPIRED",
                                        actor="system", note="No response before the request expired",
                                        occurred_at=r.expires_at))
            return
        r.status, r.acknowledged_at = "ACKNOWLEDGED", ack
        events.append(ReferralEvent(referral_id=r.id, from_status="SUBMITTED", to_status="ACKNOWLEDGED",
                                    actor=staff_actor, occurred_at=ack))
        decided = ack + timedelta(minutes=rr.uniform(2, 10) if urgency == "EMERGENCY" else rr.uniform(5, 50))
        decided = min(decided, r.expires_at - timedelta(minutes=1))
        tight = need.resources and pf.PRESSURE.get((f.key, need.resources[0]), 1.0) > 1.1
        declined = rr.random() < (0.35 if tight else 0.12)
        r.responded_at, r.responded_by = decided, self.staff[f.key].id
        if declined:
            reason = rr.choice(["NO_BED", "NO_BED", "NO_SPECIALIST", "NO_EQUIPMENT", "REFER_ELSEWHERE"])
            r.status, r.decline_reason = "DECLINED", reason
            r.hospital_note = {
                "NO_BED": "All beds of this type are occupied right now. Please try the next hospital on your list.",
                "NO_SPECIALIST": "The specialist is not on duty tonight; please go to a medical college hospital.",
                "NO_EQUIPMENT": "The scanner is unavailable at the moment.",
                "REFER_ELSEWHERE": "This needs a higher centre; please go to the nearest medical college."}[reason]
        else:
            r.status = "CONFIRMED"
            r.hospital_note = rr.choice([
                "Come directly to the emergency entrance and show this reference at the triage desk.",
                "The team has been informed. Please bring previous reports and current medicines.",
                "Ask for the casualty medical officer on arrival.",
                "We can receive you. Expect a short wait at triage if several patients arrive together."])
        events.append(ReferralEvent(referral_id=r.id, from_status="ACKNOWLEDGED", to_status=r.status,
                                    actor=staff_actor, note=r.hospital_note, occurred_at=decided))
        if r.status == "CONFIRMED" and r.bed_hold_requested:
            beds = [c for c in (need.resources or ()) if c in self.inv[f.key] and c.endswith("_BED")]
            code = beds[0] if beds else ("EMERGENCY_BED" if "EMERGENCY_BED" in self.inv[f.key] else None)
            if code:
                r.held_resource_code, r.bed_held_at = code, decided
                r.bed_hold_expires_at = decided + timedelta(minutes=60)
                reason = rr.choices(["ARRIVED", "EXPIRED", "NO_SHOW", "RELEASED"], [80, 8, 6, 6])[0]
                released = decided + (timedelta(minutes=rr.uniform(15, 55)) if reason != "EXPIRED"
                                      else timedelta(minutes=60))
                r.bed_hold_released_at, r.bed_hold_release_reason = released, reason
                events.append(ReferralEvent(referral_id=r.id, from_status="CONFIRMED", to_status="CONFIRMED",
                                            kind="BED_HELD", actor=staff_actor, occurred_at=decided,
                                            note=f"{code.replace('_', ' ').title()} held for 60 minutes"))
                events.append(ReferralEvent(referral_id=r.id, from_status="CONFIRMED", to_status="CONFIRMED",
                                            kind="BED_RELEASED", actor="system" if reason == "EXPIRED" else staff_actor,
                                            occurred_at=released,
                                            note=f"Bed hold ended: {reason.lower().replace('_', ' ')}"))
        r.updated_at = decided

    def _notify_patient(self, r, h: Hospital) -> None:
        title = {"CONFIRMED": f"{h.name} can receive you", "DECLINED": f"{h.name} cannot take your request",
                 "EXPIRED": f"Request {r.reference} expired"}[r.status]
        body = {"CONFIRMED": f"Request {r.reference} confirmed. Go to {h.name} or call {h.emergency_phone}.",
                "DECLINED": f"Request {r.reference} was declined. Please choose another hospital or call 108 in an "
                            "emergency.",
                "EXPIRED": f"{h.name} did not respond in time. Please call the hospital directly or choose another."
                }[r.status]
        at = r.responded_at or r.expires_at
        self.db.add(Notification(user_id=r.patient_user_id, kind=f"referral.{r.status.lower()}", title=title,
                                 body=body, data={"referral_id": str(r.id)}, created_at=at,
                                 read_at=at + timedelta(minutes=3) if at < self.now - timedelta(hours=3) else None))

    def visits(self) -> None:
        """OPD visits: the past week (completed / no-show), today's token queue and the next few days."""
        from ..appointments.models import Appointment

        db, now = self.db, self.now
        today = ist_day(now)
        now_ist = now.astimezone(pf.IST)
        by_spec: dict[str | None, list[tuple[str, str | None]]] = defaultdict(list)
        for text_, spec, sex in cat.VISIT_REASONS:
            by_spec[spec].append((text_, sex))
        base = {"MEDICAL_COLLEGE": 16, "SUPER_SPECIALTY": 6, "MULTI_SPECIALTY": 8, "SUB_DISTRICT_HOSPITAL": 7,
                "COMMUNITY_HEALTH_CENTRE": 4, "PRIMARY_HEALTH_CENTRE": 3}
        rows: list[dict[str, Any]] = []
        for f in FACILITIES:
            if "OUTPATIENT" not in self.services[f.key]:
                continue
            h, staff = self.hospitals[f.key], self.staff[f.key]
            # General OPD (None) plus every department that sees outpatients for the reasons we have.
            opd: list[tuple[str | None, Any]] = [(None, None)] + [
                (s, d) for s, d in self.departments[f.key].items() if s not in pf.OPD_EXCLUDE and by_spec.get(s)]
            for offset in range(*VISIT_DAYS):
                day = today + timedelta(days=offset)
                if day.weekday() == 6:
                    continue
                rr = pf.rng_for("visits", f.key, day)
                tokens: dict[Any, int] = defaultdict(int)
                for _ in range(int(base[f.type] * rr.uniform(0.6, 1.3) * (1.6 if f.key in pf.SHOWCASE else 1))):
                    spec, dept = rr.choice(opd[1:]) if len(opd) > 1 and rr.random() > 0.25 else opd[0]
                    reason, sex = rr.choice(by_spec[spec] + (by_spec["GENERAL_MEDICINE"] if spec is None else []))
                    pool = [p for p in self.patients if not sex or p[1].gender == sex]
                    user, profile, district = rr.choice(pool)
                    session = "MORNING" if rr.random() < 0.65 else "AFTERNOON"
                    requested_at = datetime.combine(day - timedelta(days=rr.randint(1, 3)), datetime.min.time(),
                                                    tzinfo=pf.IST) + timedelta(hours=rr.uniform(8, 21))
                    if requested_at > now:
                        requested_at = now - timedelta(hours=rr.uniform(1, 10))
                    if offset > 0 and rr.random() < 0.4:
                        status = "REQUESTED"
                    elif offset < 0:
                        status = rr.choices(["COMPLETED", "NO_SHOW", "CANCELLED", "DECLINED"], [82, 8, 5, 5])[0]
                    else:
                        status = "CONFIRMED"
                    token = time_str = None
                    if status in ("COMPLETED", "NO_SHOW", "CONFIRMED", "CANCELLED"):
                        tokens[dept] += 1
                        token = tokens[dept]
                        start = 9 * 60 if session == "MORNING" else 14 * 60
                        mins = start + min(token - 1, 14) * 15
                        time_str = f"{mins // 60:02d}:{mins % 60:02d}"
                        if offset == 0:  # today's queue follows the clock
                            slot = datetime.combine(day, datetime.min.time(), tzinfo=pf.IST) + timedelta(minutes=mins)
                            if slot + timedelta(minutes=30) < now_ist:
                                status = "COMPLETED" if rr.random() < 0.9 else "NO_SHOW"
                            elif slot <= now_ist:
                                status = "CHECKED_IN"
                    if status == "CANCELLED":
                        token = time_str = None  # cancelled before the hospital confirmed
                    responded = None if status == "REQUESTED" else requested_at + timedelta(hours=rr.uniform(0.3, 6))
                    if responded and responded > now:
                        responded = now - timedelta(minutes=5)
                    rows.append(dict(
                        id=uuid.uuid4(), reference=_ref("AP", rr), patient_user_id=user.id, hospital_id=h.id,
                        department_id=dept, visit_date=day, session=session, reason=reason,
                        contact_phone=user.phone, consent_id=self.consent(user, h, requested_at), status=status,
                        token_number=token, scheduled_time=time_str,
                        hospital_note="Please declare the reason at the OPD registration counter."
                        if status == "CONFIRMED" and rr.random() < 0.2 else
                        ("Doctor on leave that day; please choose another date." if status == "DECLINED" else None),
                        responded_by=staff.id if responded else None, responded_at=responded,
                        created_at=requested_at, updated_at=responded or requested_at))
        for i in range(0, len(rows), 2000):
            db.execute(insert(Appointment), rows[i:i + 2000])
        self.counts["opd_visits"] = len(rows)
        db.flush()

    def applications(self) -> None:
        db = self.db
        for i, a in enumerate(cat.PENDING_APPLICATIONS):
            fake = Facility(f"app{i}", a["name"], a["district"], a["type"], a["ownership"], a["town"], a["lat"],
                            a["lon"], a["pincode"], a["street"], a["std"])
            name, role = a["applicant"]
            h = hospitals.create_hospital(db, schemas.HospitalCreate(
                name=a["name"], hospital_type=a["type"], ownership=a["ownership"], address_line=a["street"],
                city=a["town"], pincode=a["pincode"], district_code=a["district"],
                location=schemas.Point(lat=a["lat"], lon=a["lon"]), phone=phone_for(fake, 2000 + i),
                is_24x7=False, registration_number=f"JK/CEA/2026/{7300 + i * 11}"), actor=None, status="PENDING",
                is_synthetic=True, evidence={"applicant": {
                    "full_name": name, "designation": role, "email": f"{name.split()[0].lower()}.applicant@{DOMAIN}",
                    "phone": "+9190" + f"{pf.rng_for('applicant', i).randint(0, 99_999_999):08d}"}})
            h.created_at = self.now - timedelta(days=1 + i * 2, hours=3)
            if a["status"] == "UNDER_REVIEW":
                h.verification_status = "UNDER_REVIEW"
                db.add(HospitalVerification(hospital_id=h.id, from_status="PENDING", to_status="UNDER_REVIEW",
                                            decided_by=self.ops.id, decided_at=self.now - timedelta(hours=20),
                                            notes="Clinical establishment certificate requested from the applicant"))
            self.counts["pending_applications"] += 1
        db.flush()

    def live_holds(self) -> None:
        """A few beds held right now, placed through the real confirm-with-hold path (updates `reserved`)."""
        from ..referrals import service as referrals
        from ..referrals.models import ReferralRequest

        db = self.db
        for key in ("tims", "cims", "trikuta-heart", "dal-view"):
            h = self.hospitals[key]
            rr = pf.rng_for("hold", key, ist_day(self.now))
            free = [p for p in self.patients if not db.execute(select(ReferralRequest.id).where(
                ReferralRequest.patient_user_id == p[0].id,
                ReferralRequest.status.in_(("SUBMITTED", "ACKNOWLEDGED")))).first()]
            intake = pf.INTAKE_BY_ID[rr.choice(["cardiac-en", "stroke-en", "icu-en", "unconscious-en"])]
            user, _, _ = pf.pick_patient(free, intake, self.now.year, rr)
            created = self.now - timedelta(minutes=rr.uniform(10, 25))
            a = self.assess(user, intake, created - timedelta(minutes=2))
            need = rules.NEEDS.get(a.need_code or "EMERGENCY_CARE") or rules.NEEDS["EMERGENCY_CARE"]
            r = ReferralRequest(
                reference=_ref("PR", rr), patient_user_id=user.id, hospital_id=h.id, specialty_code=need.specialty,
                required_resources=list(need.resources), required_services=list(need.services), urgency=a.urgency,
                patient_note=intake.get("note"), contact_phone=user.phone, consent_id=self.consent(user, h, created),
                status="SUBMITTED", expires_at=self.now + timedelta(minutes=25), assessment_id=a.id,
                bed_hold_requested=True, created_at=created, updated_at=created)
            db.add(r)
            db.flush()
            from ..referrals.models import ReferralEvent

            db.add(ReferralEvent(referral_id=r.id, from_status=None, to_status="SUBMITTED", actor=f"user:{user.id}",
                                 occurred_at=created))
            db.commit()
            opts = [o for o in referrals.bed_options(db, h) if o["available"] > 0]
            code = next((o["code"] for o in opts if o["code"] in (need.resources or ())), None) or \
                next((o["code"] for o in opts if o["code"] in ("ICU_BED", "EMERGENCY_BED")), None)
            referrals.acknowledge(db, self.staff_principal(key), h, r.id)
            referrals.respond(db, self.staff_principal(key), h, r.id, decision="CONFIRMED",
                              note="Bed kept ready. Come straight to the emergency entrance.",
                              decline_reason=None, hold_resource_code=code)
            self.counts["beds_held_now"] += 1


def seed(db: Session, *, password: str, now: datetime | None = None, patients: int = 420,
         log: Callable[[str], None] = print) -> dict[str, Any]:
    return Seeder(db, password=password, now=now, patients=patients, log=log).run()
