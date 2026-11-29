"""Operator CLI.

    python -m prana.cli create-admin --email ops@example.org --name "Ops Lead"   # password from PRANA_ADMIN_PASSWORD
    python -m prana.cli seed-demo            # SYNTHETIC demo data — refused in staging/production
    python -m prana.cli verify-audit         # recompute the audit hash chain
    python -m prana.cli import-osm-hospitals   # real J&K hospitals from OpenStreetMap (after scripts/prepare_maps.sh)
    python -m prana.cli reset-access --email someone@example.org [--password]   # lost authenticator / password

All demo records are flagged ``is_synthetic=true`` and labelled "Demo" in their names.
"""

from __future__ import annotations

import argparse
import getpass
import os
import sys
from datetime import timedelta

from sqlalchemy import select

from . import models  # noqa: F401
from .audit import service as audit
from .core.config import get_settings
from .core.db import session_factory
from .core.rbac import Principal, Role
from .core.security import hash_password, utcnow, validate_password_strength
from .geo.models import District
from .hospitals.models import Hospital, HospitalService
from .identity.models import RefreshToken, RoleAssignment, User

# (name, district, type, lat, lon, services, {resource: (total, occupied, reserved, oos)})
DEMO_HOSPITALS = [
    ("Demo Government Medical College, Jammu", "JK-JMU", "MEDICAL_COLLEGE", 32.7357, 74.8640,
     ["EMERGENCY_DEPARTMENT", "TRAUMA_CENTRE", "INTENSIVE_CARE", "CARDIAC_CATH", "STROKE_CARE", "BLOOD_BANK",
      "LABORATORY", "PHARMACY", "RADIOLOGY_IMAGING", "DIALYSIS", "LABOUR_DELIVERY", "NEONATAL_CARE", "SURGERY",
      "OUTPATIENT", "BURNS_CARE"],
     {"ICU_BED": (40, 33, 2, 1), "EMERGENCY_BED": (30, 22, 0, 0), "GENERAL_BED": (600, 512, 0, 10),
      "NICU_BED": (20, 17, 0, 0), "VENTILATOR": (28, 21, 0, 2), "CATH_LAB": (2, 1, 0, 0), "CT_SCAN": (2, 1, 0, 0),
      "MRI": (1, 1, 0, 0), "OPERATION_THEATRE": (12, 9, 0, 1), "DIALYSIS_MACHINE": (14, 10, 0, 1),
      "BURN_BED": (10, 6, 0, 0)}),
    ("Demo Super Speciality Hospital, Jammu", "JK-JMU", "SUPER_SPECIALTY", 32.7105, 74.8460,
     ["EMERGENCY_DEPARTMENT", "INTENSIVE_CARE", "CARDIAC_CATH", "STROKE_CARE", "LABORATORY", "PHARMACY",
      "RADIOLOGY_IMAGING", "DIALYSIS", "OUTPATIENT"],
     {"ICU_BED": (30, 30, 0, 0), "VENTILATOR": (20, 18, 0, 1), "CATH_LAB": (2, 2, 0, 0), "CT_SCAN": (1, 0, 0, 0),
      "MRI": (1, 0, 0, 0), "DIALYSIS_MACHINE": (10, 6, 0, 0), "EMERGENCY_BED": (15, 9, 0, 0)}),
    ("Demo District Hospital, Udhampur", "JK-UDH", "DISTRICT_HOSPITAL", 32.9246, 75.1350,
     ["EMERGENCY_DEPARTMENT", "INTENSIVE_CARE", "BLOOD_BANK", "LABORATORY", "PHARMACY", "RADIOLOGY_IMAGING",
      "LABOUR_DELIVERY", "SURGERY", "OUTPATIENT"],
     {"ICU_BED": (10, 6, 1, 0), "EMERGENCY_BED": (12, 7, 0, 0), "GENERAL_BED": (200, 150, 0, 5),
      "VENTILATOR": (6, 3, 0, 1), "OXYGEN_SUPPORT": (40, 22, 0, 0), "CT_SCAN": (1, 0, 0, 0), "XRAY": (2, 1, 0, 0),
      "MATERNITY_BED": (30, 21, 0, 0), "OPERATION_THEATRE": (4, 2, 0, 0)}),
    ("Demo District Hospital, Reasi", "JK-RSI", "DISTRICT_HOSPITAL", 33.0806, 74.8350,
     ["EMERGENCY_DEPARTMENT", "BLOOD_BANK", "LABORATORY", "PHARMACY", "RADIOLOGY_IMAGING", "LABOUR_DELIVERY",
      "OUTPATIENT"],
     {"ICU_BED": (6, 5, 0, 0), "EMERGENCY_BED": (8, 3, 0, 0), "GENERAL_BED": (100, 64, 0, 2),
      "OXYGEN_SUPPORT": (20, 9, 0, 0), "VENTILATOR": (2, 1, 0, 1), "XRAY": (1, 0, 0, 0),
      "MATERNITY_BED": (12, 8, 0, 0)}),
    ("Demo Community Health Centre, Katra", "JK-RSI", "COMMUNITY_HEALTH_CENTRE", 32.9917, 74.9319,
     ["EMERGENCY_DEPARTMENT", "LABORATORY", "PHARMACY", "OUTPATIENT", "LABOUR_DELIVERY"],
     {"EMERGENCY_BED": (6, 2, 0, 0), "GENERAL_BED": (30, 14, 0, 0), "OXYGEN_SUPPORT": (10, 3, 0, 0),
      "XRAY": (1, 0, 0, 0)}),
    ("Demo District Hospital, Kathua", "JK-KTH", "DISTRICT_HOSPITAL", 32.3700, 75.5200,
     ["EMERGENCY_DEPARTMENT", "INTENSIVE_CARE", "BLOOD_BANK", "LABORATORY", "PHARMACY", "RADIOLOGY_IMAGING",
      "DIALYSIS", "OUTPATIENT"],
     {"ICU_BED": (8, 7, 1, 0), "EMERGENCY_BED": (10, 6, 0, 0), "GENERAL_BED": (150, 101, 0, 0),
      "VENTILATOR": (4, 3, 0, 0), "CT_SCAN": (1, 0, 0, 1), "DIALYSIS_MACHINE": (6, 5, 0, 0)}),
    ("Demo Primary Health Centre, Samba", "JK-SMB", "PRIMARY_HEALTH_CENTRE", 32.5620, 75.1190,
     ["OUTPATIENT", "LABORATORY", "PHARMACY"], {"GENERAL_BED": (6, 2, 0, 0)}),
    ("Demo Government Medical College, Srinagar", "JK-SGR", "MEDICAL_COLLEGE", 34.0870, 74.8020,
     ["EMERGENCY_DEPARTMENT", "TRAUMA_CENTRE", "INTENSIVE_CARE", "CARDIAC_CATH", "STROKE_CARE", "BLOOD_BANK",
      "LABORATORY", "PHARMACY", "RADIOLOGY_IMAGING", "DIALYSIS", "LABOUR_DELIVERY", "NEONATAL_CARE", "SURGERY",
      "OUTPATIENT"],
     {"ICU_BED": (50, 41, 2, 2), "EMERGENCY_BED": (40, 30, 0, 0), "GENERAL_BED": (800, 690, 0, 20),
      "NICU_BED": (30, 26, 0, 0), "PICU_BED": (12, 10, 0, 0), "VENTILATOR": (40, 31, 0, 3),
      "CATH_LAB": (2, 1, 0, 0), "CT_SCAN": (3, 2, 0, 0), "MRI": (2, 1, 0, 0), "OPERATION_THEATRE": (16, 12, 0, 1)}),
    ("Demo District Hospital, Anantnag", "JK-ANT", "DISTRICT_HOSPITAL", 33.7300, 75.1500,
     ["EMERGENCY_DEPARTMENT", "INTENSIVE_CARE", "BLOOD_BANK", "LABORATORY", "PHARMACY", "LABOUR_DELIVERY",
      "OUTPATIENT"],
     {"ICU_BED": (8, 8, 0, 0), "EMERGENCY_BED": (10, 8, 0, 0), "GENERAL_BED": (180, 160, 0, 4),
      "VENTILATOR": (4, 4, 0, 0), "MATERNITY_BED": (20, 17, 0, 0)}),
    ("Demo District Hospital, Baramulla", "JK-BRM", "DISTRICT_HOSPITAL", 34.2000, 74.3500,
     ["EMERGENCY_DEPARTMENT", "INTENSIVE_CARE", "LABORATORY", "PHARMACY", "RADIOLOGY_IMAGING", "OUTPATIENT"],
     {"ICU_BED": (6, 3, 0, 0), "EMERGENCY_BED": (8, 4, 0, 0), "GENERAL_BED": (120, 88, 0, 0),
      "CT_SCAN": (1, 0, 0, 0)}),
]
DEMO_DOCTORS = [  # (hospital index, name, registration, specialty, kind, confirmed)
    (0, "Dr Demo Sharma", "DEMO-1001", "CARDIOLOGY", "ON_DUTY", True),
    (0, "Dr Demo Wani", "DEMO-1002", "NEUROLOGY", "ON_CALL", False),
    (0, "Dr Demo Gupta", "DEMO-1003", "EMERGENCY_MEDICINE", "ON_DUTY", True),
    (1, "Dr Demo Kaul", "DEMO-1004", "CARDIOLOGY", "ON_DUTY", False),
    (2, "Dr Demo Singh", "DEMO-1005", "GENERAL_MEDICINE", "ON_DUTY", True),
    (2, "Dr Demo Bhat", "DEMO-1006", "OBSTETRICS_GYNAECOLOGY", "ON_CALL", False),
    (3, "Dr Demo Raina", "DEMO-1007", "EMERGENCY_MEDICINE", "ON_DUTY", True),
    (7, "Dr Demo Mir", "DEMO-1008", "CARDIOLOGY", "ON_DUTY", True),
    (7, "Dr Demo Lone", "DEMO-1009", "PAEDIATRICS", "ON_DUTY", False),
]
DEMO_DOMAIN = "demo.prana.example"


def _password() -> str:
    pw = os.environ.get("PRANA_ADMIN_PASSWORD") or getpass.getpass("Password: ")
    problem = validate_password_strength(pw)
    if problem:
        sys.exit(f"error: {problem}")
    return pw


def create_admin(email: str, name: str) -> None:
    with session_factory()() as db:
        if db.execute(select(User).where(User.email == email.lower())).scalar_one_or_none():
            sys.exit("error: a user with this email already exists")
        u = User(email=email.lower(), full_name=name, password_hash=hash_password(_password()), status="ACTIVE",
                 email_verified_at=utcnow())
        db.add(u)
        db.flush()
        db.add(RoleAssignment(user_id=u.id, role=Role.PLATFORM_ADMIN.value))
        audit.record(db, action="platform_admin.created", entity_type="user", entity_id=u.id, actor_type="SYSTEM",
                     meta={"via": "cli"})
        db.commit()
    print(f"Platform administrator {email} created. Enrol MFA at first sign-in.")


def reset_access(email: str, set_password: bool) -> None:
    """Account recovery run by an operator with server access (there is no self-service MFA reset).

    Clears the TOTP enrolment (the user must enrol again at next sign-in), signs the account out everywhere,
    unlocks it, optionally sets a new password, and writes an audit record. Verify the person's identity out of
    band before running this.
    """
    with session_factory()() as db:
        u = db.execute(select(User).where(User.email == email.lower())).scalar_one_or_none()
        if u is None:
            sys.exit("error: no user with this email")
        u.mfa_enabled, u.mfa_secret_enc, u.mfa_last_step = False, None, None
        u.failed_login_count, u.locked_until = 0, None
        if set_password:
            u.password_hash = hash_password(_password())
        now = utcnow()
        for rt in db.execute(select(RefreshToken).where(RefreshToken.user_id == u.id,
                                                        RefreshToken.revoked_at.is_(None))).scalars():
            rt.revoked_at = now
        audit.record(db, action="user.access_reset", entity_type="user", entity_id=u.id, actor_type="SYSTEM",
                     meta={"via": "cli", "password_reset": set_password})
        db.commit()
    print(f"Access reset for {email}: MFA cleared, sessions revoked"
          + (", password changed" if set_password else "") + ". They must enrol MFA again at next sign-in.")


def import_osm_hospitals(hospitals: str, districts: str) -> None:
    from .directory import service as directory

    for path in (hospitals, districts):
        if not os.path.exists(path):
            sys.exit(f"error: {path} not found. Run scripts/prepare_maps.sh first.")
    with session_factory()() as db:
        r = directory.import_osm(db, hospitals, districts)
    print(f"OpenStreetMap hospitals: {r.imported} new, {r.updated} updated, {r.deactivated} no longer mapped, "
          f"{r.linked} linked to onboarded hospitals; skipped {r.skipped_unnamed} unnamed, "
          f"{r.skipped_outside} outside J&K, {r.skipped_other} other.")


def seed_demo() -> None:
    from .doctors import service as doctors
    from .hospitals import schemas
    from .hospitals import service as hospitals
    from .resources import service as resources

    s = get_settings()
    if s.is_production_like:
        sys.exit("error: refusing to seed SYNTHETIC demo data in a staging/production environment")
    password = os.environ.get("PRANA_DEMO_PASSWORD", "Prana-Demo-2026!")
    with session_factory()() as db:
        if db.execute(select(Hospital.id).where(Hospital.is_synthetic.is_(True))).first():
            print("Demo data already present — nothing to do.")
            return

        def user(email: str, name: str, role: Role, **scope) -> User:
            u = User(email=email, full_name=name, password_hash=hash_password(password), status="ACTIVE",
                     is_synthetic=True, email_verified_at=utcnow())
            db.add(u)
            db.flush()
            db.add(RoleAssignment(user_id=u.id, role=role.value, **scope))
            return u

        ops = user(f"ops@{DEMO_DOMAIN}", "Demo Platform Operations", Role.PLATFORM_ADMIN)
        user(f"state@{DEMO_DOMAIN}", "Demo State Health Authority", Role.STATE_AUTHORITY, state_code="JK")
        jammu = db.execute(select(District).where(District.code == "JK-JMU")).scalar_one()
        user(f"district.jammu@{DEMO_DOMAIN}", "Demo District Authority Jammu", Role.DISTRICT_AUTHORITY,
             district_id=jammu.id)
        db.flush()
        actor = Principal(user_id=ops.id, grants=[])
        created: list[Hospital] = []
        for i, (name, dcode, htype, lat, lon, services, inv) in enumerate(DEMO_HOSPITALS):
            h = hospitals.create_hospital(db, schemas.HospitalCreate(
                name=name, hospital_type=htype, ownership="PUBLIC", address_line="Synthetic address for demo",
                city=name.split(", ")[-1], district_code=dcode, location=schemas.Point(lat=lat, lon=lon),
                phone="+911912000000", emergency_phone="+911912000108", is_24x7=htype != "PRIMARY_HEALTH_CENTRE",
                registration_number=f"DEMO-REG-{i + 1:03d}"), actor=actor, status="VERIFIED", is_synthetic=True)
            h.verified_at, h.verified_by = utcnow(), ops.id
            admin = user(f"admin{i + 1}@{DEMO_DOMAIN}", f"Demo Admin – {h.name}", Role.HOSPITAL_ADMIN,
                         hospital_id=h.id)
            user(f"staff{i + 1}@{DEMO_DOMAIN}", f"Demo Staff – {h.name}", Role.HOSPITAL_STAFF, hospital_id=h.id)
            db.flush()
            for code in services:
                db.add(HospitalService(hospital_id=h.id, service_code=code, status="AVAILABLE", is_24x7=h.is_24x7,
                                       source="SYSTEM", reported_by="seed"))
            hp = Principal(user_id=admin.id, grants=[])
            for code, (total, occ, res, oos) in inv.items():
                resources.apply_update(db, hp, h, resources.CanonicalUpdate(
                    resource_code=code, total_capacity=total, occupied=occ, reserved=res, out_of_service=oos,
                    notes="Synthetic demo figure"), source="SYSTEM", commit=False)
            created.append(h)
        db.flush()
        now = utcnow()
        for idx, name, reg, spec, kind, confirmed in DEMO_DOCTORS:
            h = created[idx]
            hp = Principal(user_id=ops.id, grants=[])
            doc, _ = doctors.add_doctor(db, hp, h, {"full_name": name, "registration_number": reg,
                                                    "registration_council": "Demo Council", "specialty_code": spec,
                                                    "qualification": "Synthetic"}, commit=False)
            shift = doctors.create_shift(db, hp, h, {"doctor_id": doc.id, "kind": kind,
                                                     "starts_at": now - timedelta(hours=2),
                                                     "ends_at": now + timedelta(hours=10)}, commit=False)
            if confirmed:
                shift.status, shift.confirmed_at, shift.confirmed_by = "CONFIRMED", now, ops.id
        # Make one feed deliberately stale so the UI shows the STALE state honestly.
        from sqlalchemy import update

        from .resources.models import ResourceInventory
        db.execute(update(ResourceInventory).where(ResourceInventory.hospital_id == created[5].id)
                   .values(reported_at=now - timedelta(hours=3)))
        db.commit()
    print(f"Seeded {len(DEMO_HOSPITALS)} SYNTHETIC hospitals. Demo accounts (password: {password}):")
    print(f"  ops@{DEMO_DOMAIN} (platform) | state@{DEMO_DOMAIN} | district.jammu@{DEMO_DOMAIN}")
    print(f"  admin1..{len(DEMO_HOSPITALS)}@{DEMO_DOMAIN} (hospital admins) | staff1..@{DEMO_DOMAIN}")
    print("  Patients sign in with any mobile number; in development the OTP is printed in the API log.")


def verify_audit() -> None:
    with session_factory()() as db:
        ok, broken = audit.verify_chain(db)
    print("Audit chain OK" if ok else f"Audit chain BROKEN at id {broken}")
    sys.exit(0 if ok else 2)


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(prog="prana")
    sub = p.add_subparsers(dest="cmd", required=True)
    ca = sub.add_parser("create-admin")
    ca.add_argument("--email", required=True)
    ca.add_argument("--name", required=True)
    sub.add_parser("seed-demo")
    sub.add_parser("verify-audit")
    oi = sub.add_parser("import-osm-hospitals", help="List real J&K hospitals from OpenStreetMap")
    oi.add_argument("--hospitals", default="/map-data/jk-hospitals.geojsonseq")
    oi.add_argument("--districts", default="/map-data/jk-districts.geojsonseq")
    ra = sub.add_parser("reset-access", help="Recover an account: clear MFA, revoke sessions, unlock")
    ra.add_argument("--email", required=True)
    ra.add_argument("--password", action="store_true", help="also set a new password (PRANA_ADMIN_PASSWORD or prompt)")
    a = p.parse_args(argv)
    {"create-admin": lambda: create_admin(a.email, a.name), "seed-demo": seed_demo,
     "verify-audit": verify_audit, "reset-access": lambda: reset_access(a.email, a.password),
     "import-osm-hospitals": lambda: import_osm_hospitals(a.hospitals, a.districts)}[a.cmd]()


if __name__ == "__main__":
    main()
