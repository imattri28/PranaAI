"""Operator CLI.

    python -m prana.cli create-admin --email ops@example.org --name "Ops Lead"   # password from PRANA_ADMIN_PASSWORD
    python -m prana.cli seed-demo [--fresh]  # SYNTHETIC network (prana.demo) — refused in staging/production
    python -m prana.cli verify-audit         # recompute the audit hash chain
    python -m prana.cli import-osm-hospitals   # real J&K hospitals from OpenStreetMap (after scripts/prepare_maps.sh)
    python -m prana.cli reset-access --email someone@example.org [--password]   # lost authenticator / password

All seeded records are flagged ``is_synthetic=true``; facility names are fictional (see prana/demo/catalogue.py).
"""

from __future__ import annotations

import argparse
import getpass
import os
import sys

from sqlalchemy import select

from . import models  # noqa: F401
from .audit import service as audit
from .core.config import get_settings
from .core.db import session_factory
from .core.rbac import Role
from .core.security import hash_password, utcnow, validate_password_strength
from .identity.models import RefreshToken, RoleAssignment, User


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


def import_osm_hospitals(hospitals: str, districts: str, curation: bool = True) -> None:
    from .directory import curated_jk
    from .directory import service as directory

    for path in (hospitals, districts):
        if not os.path.exists(path):
            sys.exit(f"error: {path} not found. Run scripts/prepare_maps.sh first.")
    with session_factory()() as db:
        r = directory.import_osm(db, hospitals, districts, curated=curated_jk.CURATED if curation else ())
        listed = directory.stats(db)["listed"]
    print(f"OpenStreetMap hospitals: {r.imported} new, {r.updated} updated, {r.deactivated} no longer listed, "
          f"{r.merged} duplicates merged, {r.linked} linked to onboarded hospitals; skipped {r.skipped_unnamed} "
          f"unnamed, {r.skipped_outside} outside J&K, {r.skipped_other} other (vets, parts of a hospital, "
          f"not open yet).")
    if curation:
        print(f"Verified details ({curated_jk.DATASET_VERSION}): {r.curated} listings corrected from official "
              f"sources, {r.curated_added} added, {r.curated_hidden} hidden.")
        if r.curated_missing:
            print(f"  warning: not found in this OpenStreetMap extract, check curated_jk.py: "
                  f"{', '.join(r.curated_missing)}")
    print(f"Listed now: {listed} real hospitals (no availability shown for any of them).")


def seed_demo(fresh: bool, patients: int) -> None:
    from .demo import seed as demo

    s = get_settings()
    if s.is_production_like:
        sys.exit("error: refusing to seed SYNTHETIC demo data in a staging/production environment")
    password = os.environ.get("PRANA_DEMO_PASSWORD", "Prana-Demo-2026!")
    with session_factory()() as db:
        try:
            if fresh:
                demo.wipe(db)
                print("Removed previous operational data (catalogues, map directory and audit log kept).")
            counts = demo.seed(db, password=password, patients=patients)
        except demo.SeedRefused as exc:
            sys.exit(f"error: {exc}")
    print("Seeded a SYNTHETIC network (every record flagged is_synthetic):")
    for k, v in counts.items():
        print(f"  {k.replace('_', ' ')}: {v}")
    print(f"Accounts (password {password}):")
    print(f"  ops@{demo.DOMAIN} (platform admin) | state@{demo.DOMAIN} | jammu.district@{demo.DOMAIN} | "
          f"srinagar.district@{demo.DOMAIN}")
    print(f"  Hospitals: <key>@{demo.DOMAIN} (admin) and <key>.desk@{demo.DOMAIN} (staff), e.g. tims@{demo.DOMAIN} "
          f"(Tawi Institute of Medical Sciences, Jammu), cims@{demo.DOMAIN} (Chinar Institute, Srinagar).")
    print("  Patients sign in with their own mobile number or email; in development the code is shown on screen.")
    print("Keep it live: set DEMO_SIMULATION_ENABLED=true for the worker (development only).")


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
    sd = sub.add_parser("seed-demo", help="Seed a realistic SYNTHETIC network (development only)")
    sd.add_argument("--fresh", action="store_true", help="first remove ALL users, hospitals and their data")
    sd.add_argument("--patients", type=int, default=420)
    sub.add_parser("verify-audit")
    oi = sub.add_parser("import-osm-hospitals", help="List real J&K hospitals from OpenStreetMap")
    oi.add_argument("--hospitals", default="/map-data/jk-hospitals.geojsonseq")
    oi.add_argument("--districts", default="/map-data/jk-districts.geojsonseq")
    oi.add_argument("--no-curation", action="store_true",
                    help="skip the verified corrections in prana/directory/curated_jk.py (OpenStreetMap data only)")
    ra = sub.add_parser("reset-access", help="Recover an account: clear MFA, revoke sessions, unlock")
    ra.add_argument("--email", required=True)
    ra.add_argument("--password", action="store_true", help="also set a new password (PRANA_ADMIN_PASSWORD or prompt)")
    a = p.parse_args(argv)
    {"create-admin": lambda: create_admin(a.email, a.name), "seed-demo": lambda: seed_demo(a.fresh, a.patients),
     "verify-audit": verify_audit, "reset-access": lambda: reset_access(a.email, a.password),
     "import-osm-hospitals": lambda: import_osm_hospitals(a.hospitals, a.districts, not a.no_curation)}[a.cmd]()


if __name__ == "__main__":
    main()
