"""Fixtures for v1 platform tests. They run against a real PostgreSQL/PostGIS database.

If the database is unreachable the platform tests are SKIPPED with an explicit reason (never passed).
Start it with:  docker compose up -d postgres
"""

from __future__ import annotations

import os
import uuid
from collections.abc import Iterator
from dataclasses import dataclass

import pyotp
import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url


from prana.core import ratelimit
from prana.core.config import get_settings
from prana.core.db import reset_engine, session_factory
from prana.notifications import providers

BACKEND = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "backend")

# Tables holding reference catalogues seeded by migrations — never truncated between tests.
_CATALOGUES = {"states", "districts", "resource_types", "specialties", "service_types", "alembic_version",
               "spatial_ref_sys"}


def _ensure_database(url: str) -> None:
    u = make_url(url)
    admin = create_engine(u.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as c:
        c.execute(text("SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                       "WHERE datname = :d AND pid <> pg_backend_pid()"), {"d": u.database})
        c.execute(text(f'DROP DATABASE IF EXISTS "{u.database}"'))
        c.execute(text(f'CREATE DATABASE "{u.database}"'))
    admin.dispose()


@pytest.fixture(scope="session")
def database_url() -> Iterator[str]:
    get_settings.cache_clear()
    url = get_settings().database_url
    assert make_url(url).database.endswith("_test"), "Refusing to run platform tests on a non-test database"
    try:
        _ensure_database(url)
    except Exception as exc:  # pragma: no cover - environment dependent
        pytest.skip(f"PostgreSQL not reachable for platform tests ({exc.__class__.__name__}). "
                    f"Run: docker compose up -d postgres")
    cfg = Config(f"{BACKEND}/alembic.ini")
    cfg.set_main_option("script_location", f"{BACKEND}/migrations")
    cfg.attributes["database_url"] = url
    command.upgrade(cfg, "head")
    reset_engine()
    yield url
    reset_engine()


@pytest.fixture(autouse=True)
def clean_db(request, database_url):
    yield
    engine = session_factory().kw["bind"]
    with engine.begin() as c:
        tables = [r[0] for r in c.execute(text(
            "SELECT tablename FROM pg_tables WHERE schemaname='public'")) if r[0] not in _CATALOGUES]
        # replica mode skips FK checks and user triggers (incl. the audit immutability trigger) for cleanup;
        # DELETE on these small tables is far faster than TRUNCATE.
        c.execute(text("SET LOCAL session_replication_role = replica"))
        for t in tables:
            c.execute(text(f'DELETE FROM "{t}"'))
    ratelimit.reset_memory()


class CapturingSms:
    name = "capture"

    def __init__(self):
        self.sent: list[tuple[str, str, dict]] = []

    def send(self, to_e164, message, *, template_id=None, variables=None):
        self.sent.append((to_e164, message, variables or {}))
        return "capture"

    def last_code(self, phone_e164: str) -> str:
        for to, _msg, variables in reversed(self.sent):
            if to == phone_e164:
                return variables["otp"]
        raise AssertionError(f"no SMS to {phone_e164}")


class CapturingEmail:
    name = "capture"

    def __init__(self):
        self.sent: list[tuple[str, str, str]] = []

    def send(self, to, subject, body):
        self.sent.append((to, subject, body))
        return "capture"


@pytest.fixture
def sms() -> Iterator[CapturingSms]:
    cap, mail = CapturingSms(), CapturingEmail()
    providers.set_providers_for_tests(sms=cap, email=mail)
    cap.mail = mail  # type: ignore[attr-defined]
    yield cap
    providers.set_providers_for_tests()


@pytest.fixture(scope="session")
def app(database_url):
    import main

    return main.app


@pytest.fixture
def client(app, sms) -> Iterator[TestClient]:
    # No lifespan: the v1 platform does not depend on the legacy simulators started at app startup.
    c = TestClient(app)
    yield c
    c.close()


@pytest.fixture
def db(database_url):
    s = session_factory()()
    try:
        yield s
    finally:
        s.close()


# ------------------------------------------------------------------ factories
@dataclass
class Actor:
    user_id: uuid.UUID
    email: str | None
    token: str
    totp_secret: str | None = None

    @property
    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token}"}


PASSWORD = "Correct-Horse-42"


@pytest.fixture
def factory(db, client):
    from prana.core.rbac import Role
    from prana.core.security import hash_password
    from prana.geo.models import District
    from prana.hospitals.models import Hospital
    from prana.identity.models import RoleAssignment, User

    class F:
        counter = 0

        def district(self, code: str = "JK-JMU") -> District:
            return db.query(District).filter_by(code=code).one()

        def hospital(self, *, name: str | None = None, district: str = "JK-JMU", lat: float = 32.73,
                     lon: float = 74.86, status: str = "VERIFIED", htype: str = "DISTRICT_HOSPITAL") -> Hospital:
            F.counter += 1
            d = self.district(district)
            h = Hospital(code=f"T-{F.counter:04d}-{uuid.uuid4().hex[:4]}", name=name or f"Test Hospital {F.counter}",
                         hospital_type=htype, ownership="PUBLIC", address_line="1 Test Road", city=d.name,
                         state_code="JK", district_id=d.id, location=f"SRID=4326;POINT({lon} {lat})",
                         verification_status=status, is_synthetic=True, is_24x7=True,
                         emergency_phone="+911912345678")
            db.add(h)
            db.commit()
            return h

        def user(self, role: Role, *, hospital=None, district=None, state_code=None, email=None,
                 mfa: bool = False, login: bool = True) -> Actor:
            F.counter += 1
            email = email or f"user{F.counter}-{uuid.uuid4().hex[:6]}@example.com"
            secret = pyotp.random_base32() if mfa else None
            u = User(email=email, full_name=f"{role.value.title()} {F.counter}", password_hash=hash_password(PASSWORD),
                     status="ACTIVE")
            if mfa:
                from prana.core.security import encrypt_field

                u.mfa_secret_enc, u.mfa_enabled = encrypt_field(secret), True
            db.add(u)
            db.flush()
            db.add(RoleAssignment(user_id=u.id, role=role.value, hospital_id=getattr(hospital, "id", hospital),
                                  district_id=getattr(district, "id", district), state_code=state_code))
            db.commit()
            token = ""
            if login:
                r = client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})
                assert r.status_code == 200, r.text
                body = r.json()
                if body.get("mfa_required"):
                    r = client.post("/api/v1/auth/mfa/verify",
                                    json={"mfa_token": body["mfa_token"], "code": pyotp.TOTP(secret).now()})
                    assert r.status_code == 200, r.text
                    body = r.json()
                token = body["access_token"]
            return Actor(u.id, email, token, secret)

        def patient(self, phone: str | None = None, name: str = "Asha Devi") -> Actor:
            F.counter += 1
            phone = phone or f"98{F.counter:08d}"[-10:]
            phone = "9" + phone[1:] if phone[0] not in "6789" else phone
            r = client.post("/api/v1/auth/otp/request", json={"phone": phone})
            assert r.status_code == 200, r.text
            code = client_sms().last_code("+91" + phone)
            r = client.post("/api/v1/auth/otp/verify",
                            json={"phone": phone, "code": code, "full_name": name, "accept_terms": True})
            assert r.status_code == 200, r.text
            return Actor(uuid.UUID(r.json()["user"]["id"]), None, r.json()["access_token"])

    def client_sms():
        return providers._sms_override  # type: ignore[attr-defined]

    return F()
