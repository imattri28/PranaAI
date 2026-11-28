"""Availability engine: arithmetic, constraints, idempotency, concurrency, ordering, freshness, audit."""

from __future__ import annotations

import threading
from datetime import timedelta

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError

from prana.audit.service import verify_chain
from prana.core.rbac import Principal, Role
from prana.core.security import utcnow
from prana.resources import service as rs
from prana.resources.models import ResourceEvent, ResourceInventory


def _put(client, actor, hid, code="ICU_BED", **counts):
    body = {"total_capacity": 20, "occupied": 14, "reserved": 1, "out_of_service": 2} | counts
    return client.put(f"/api/v1/hospitals/{hid}/resources/{code}", headers=actor.headers, json=body)


def test_available_is_derived_not_client_supplied(client, factory):
    h = factory.hospital()
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    r = _put(client, staff, h.id)
    assert r.status_code == 200, r.text
    res = r.json()["resource"]
    assert res["available"] == 3 and res["operational_capacity"] == 18
    assert res["status"] == "AVAILABLE" and res["version"] == 1 and res["source"] == "PORTAL"
    assert r.headers["ETag"] == '"1"'


@pytest.mark.parametrize("counts", [
    {"total_capacity": 10, "occupied": 9, "reserved": 1, "out_of_service": 1},
    {"total_capacity": 5, "occupied": 6},
])
def test_over_allocation_rejected(client, factory, counts):
    h = factory.hospital()
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    r = _put(client, staff, h.id, **counts)
    assert r.status_code == 422 and r.json()["error"]["code"] == "RESOURCE_CONSTRAINT"


def test_negative_and_unknown_type_rejected(client, factory):
    h = factory.hospital()
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    assert _put(client, staff, h.id, occupied=-1).status_code == 422
    r = _put(client, staff, h.id, code="TIME_MACHINE")
    assert r.json()["error"]["code"] == "RESOURCE_TYPE_UNKNOWN"


def test_database_check_constraint_is_last_line_of_defence(db, factory):
    h = factory.hospital()
    db.add(ResourceInventory(hospital_id=h.id, resource_code="VENTILATOR", total_capacity=2, occupied=3))
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()


def test_status_transitions(client, factory):
    h = factory.hospital()
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    assert _put(client, staff, h.id, total_capacity=4, occupied=4, reserved=0, out_of_service=0
                ).json()["resource"]["status"] == "OCCUPIED"
    assert _put(client, staff, h.id, total_capacity=4, occupied=3, reserved=1, out_of_service=0
                ).json()["resource"]["status"] == "RESERVED"
    assert _put(client, staff, h.id, total_capacity=4, occupied=0, reserved=0, out_of_service=4
                ).json()["resource"]["status"] == "OUT_OF_SERVICE"


def test_stale_detection_uses_configurable_threshold(client, factory, db):
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    _put(client, admin, h.id)
    # Age the report beyond the ICU default (30 min).
    db.execute(text("UPDATE resource_inventory SET reported_at = now() - interval '45 minutes'"))
    db.commit()
    items = client.get(f"/api/v1/hospitals/{h.id}/resources", headers=admin.headers).json()["items"]
    assert items[0]["status"] == "STALE" and items[0]["freshness_threshold_minutes"] == 30
    # Public view also says STALE — never a green "available".
    assert client.get(f"/api/v1/hospitals/{h.id}/availability").json()["items"][0]["status"] == "STALE"
    # Hospital override to 60 minutes makes it fresh again.
    assert client.put(f"/api/v1/hospitals/{h.id}/freshness/ICU_BED", headers=admin.headers,
                      json={"max_age_minutes": 60}).json()["max_age_minutes"] == 60
    items = client.get(f"/api/v1/hospitals/{h.id}/resources", headers=admin.headers).json()["items"]
    assert items[0]["status"] == "AVAILABLE"
    # Staff (no RESOURCES_CONFIGURE) cannot change thresholds.
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    assert client.put(f"/api/v1/hospitals/{h.id}/freshness/ICU_BED", headers=staff.headers,
                      json={"max_age_minutes": 600}).status_code == 403


def test_optimistic_concurrency_with_if_match(client, factory):
    h = factory.hospital()
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    _put(client, staff, h.id)
    r = client.put(f"/api/v1/hospitals/{h.id}/resources/ICU_BED", headers={**staff.headers, "If-Match": '"1"'},
                   json={"total_capacity": 20, "occupied": 15})
    assert r.status_code == 200 and r.json()["resource"]["version"] == 2
    stale = client.put(f"/api/v1/hospitals/{h.id}/resources/ICU_BED", headers={**staff.headers, "If-Match": '"1"'},
                       json={"total_capacity": 20, "occupied": 16})
    assert stale.status_code == 409 and stale.json()["error"]["details"]["current_version"] == 2


def _engine_update(db, h, eid=None, occupied=10, ts=None):
    p = Principal(user_id=None, kind="INTEGRATION", integration_client_id=None, integration_hospital_id=h.id)
    u = rs.CanonicalUpdate(resource_code="ICU_BED", total_capacity=20, occupied=occupied, external_event_id=eid,
                           source_timestamp=ts)
    return rs.apply_update(db, p, h, u, source="API")


def test_duplicate_events_are_idempotent(db, factory):
    h = factory.hospital()
    first = _engine_update(db, h, eid="evt-001", occupied=10)
    second = _engine_update(db, h, eid="evt-001", occupied=12)  # same id, different payload => ignored
    assert first.status == "APPLIED" and second.status == "DUPLICATE"
    inv = db.query(ResourceInventory).filter_by(hospital_id=h.id).one()
    assert inv.occupied == 10 and inv.version == 1
    statuses = sorted(e.status for e in db.query(ResourceEvent).filter_by(hospital_id=h.id))
    assert statuses == ["APPLIED", "DUPLICATE"]


def test_out_of_order_events_do_not_overwrite_newer_state(db, factory):
    h = factory.hospital()
    now = utcnow()
    assert _engine_update(db, h, eid="e2", occupied=12, ts=now).status == "APPLIED"
    late = _engine_update(db, h, eid="e1", occupied=5, ts=now - timedelta(minutes=10))
    assert late.status == "OUTDATED"
    assert db.query(ResourceInventory).filter_by(hospital_id=h.id).one().occupied == 12
    from prana.core.errors import ValidationFailed

    with pytest.raises(ValidationFailed):
        _engine_update(db, h, eid="e3", ts=now + timedelta(hours=1))


def test_concurrent_updates_serialise_without_lost_updates(database_url, factory):
    from prana.core.db import session_factory
    from prana.hospitals.models import Hospital

    h = factory.hospital()
    errors: list[Exception] = []
    barrier = threading.Barrier(8)

    def worker(i: int):
        s = session_factory()()
        try:
            hosp = s.get(Hospital, h.id)
            barrier.wait()
            _engine_update(s, hosp, eid=f"concurrent-{i}", occupied=i)
        except Exception as exc:  # pragma: no cover - surfaced below
            errors.append(exc)
        finally:
            s.close()

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert not errors, errors
    with session_factory()() as s:
        inv = s.query(ResourceInventory).filter_by(hospital_id=h.id).one()
        applied = s.query(ResourceEvent).filter_by(hospital_id=h.id, status="APPLIED").count()
        outdated = s.query(ResourceEvent).filter_by(hospital_id=h.id, status="OUTDATED").count()
    # Every event is accounted for and the version counts exactly the applied ones.
    assert applied + outdated == 8 and inv.version == applied


def test_concurrent_duplicate_event_applied_once(database_url, factory):
    from prana.core.db import session_factory
    from prana.hospitals.models import Hospital

    h = factory.hospital()
    results: list[str] = []
    barrier = threading.Barrier(5)

    def worker():
        s = session_factory()()
        try:
            hosp = s.get(Hospital, h.id)
            barrier.wait()
            results.append(_engine_update(s, hosp, eid="same-event", occupied=7).status)
        finally:
            s.close()

    threads = [threading.Thread(target=worker) for _ in range(5)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(results) == ["APPLIED"] + ["DUPLICATE"] * 4


def test_cross_tenant_resource_update_blocked(client, factory):
    a, b = factory.hospital(), factory.hospital()
    staff_a = factory.user(Role.HOSPITAL_STAFF, hospital=a)
    assert _put(client, staff_a, b.id).status_code == 404
    district = factory.user(Role.DISTRICT_AUTHORITY, district=factory.district())
    assert _put(client, district, a.id).status_code == 404
    patient = factory.patient()
    assert _put(client, patient, a.id).status_code == 404


def test_updates_are_audited_and_chain_verifies(client, factory, db):
    h = factory.hospital()
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    _put(client, staff, h.id)
    _put(client, staff, h.id, occupied=15)
    rows = db.execute(text("SELECT action, before, after FROM audit_logs WHERE action='resource.updated' "
                           "ORDER BY id")).all()
    assert len(rows) == 2 and rows[1].before["occupied"] == 14 and rows[1].after["occupied"] == 15
    assert verify_chain(db) == (True, None)
    events = client.get(f"/api/v1/hospitals/{h.id}/resource-events", headers=staff.headers).json()
    assert events["total"] == 2 and events["items"][0]["previous"]["occupied"] == 14


def test_audit_log_is_append_only(db, factory):
    h = factory.hospital()
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    for stmt in ("UPDATE audit_logs SET action='tampered'", "DELETE FROM audit_logs"):
        with pytest.raises(DBAPIError):
            db.execute(text(stmt))
        db.rollback()
    assert staff  # audit rows exist from login


def test_resource_change_written_to_outbox(client, factory, db):
    h = factory.hospital()
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    _put(client, staff, h.id)
    row = db.execute(text("SELECT topic, hospital_id, district_id, payload FROM outbox_events")).one()
    assert row.topic == "resource.updated" and row.hospital_id == h.id and row.district_id == h.district_id
    assert row.payload["available"] == 3


def test_metrics_use_route_templates(client, factory):
    h = factory.hospital()
    staff = factory.user(Role.HOSPITAL_STAFF, hospital=h)
    _put(client, staff, h.id)
    body = client.get("/api/v1/metrics").text
    assert 'route="/api/v1/hospitals/{hospital_id}/resources/{resource_code}"' in body
    assert str(h.id) not in body  # no high-cardinality ids in labels
    assert 'prana_resource_updates_total{source="PORTAL",status="APPLIED"}' in body
