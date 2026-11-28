"""Availability engine — the only code path that changes resource inventory.

Every source (portal, REST API, CSV, HMIS agent) calls ``apply_update`` with a canonical update.
Steps: authorise (caller) → validate → lock row → dedupe → version check → order check → persist →
event log → audit → outbox. All inside one transaction.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from ..audit import service as audit
from ..core.errors import AppError, Conflict, NotFound, ValidationFailed
from ..core.events import emit
from ..core.metrics import RESOURCE_UPDATES
from ..core.rbac import Principal
from ..core.security import utcnow
from ..hospitals.models import Hospital
from .models import FreshnessPolicy, ResourceEvent, ResourceInventory, ResourceType

MAX_CLOCK_SKEW = timedelta(minutes=5)
COUNT_FIELDS = ("total_capacity", "out_of_service", "occupied", "reserved")


@dataclass
class CanonicalUpdate:
    resource_code: str
    total_capacity: int
    occupied: int
    reserved: int = 0
    out_of_service: int = 0
    source_timestamp: datetime | None = None
    external_event_id: str | None = None
    expected_version: int | None = None
    notes: str | None = None
    available: int | None = None  # optional client echo; must match the derived value if supplied


@dataclass
class UpdateResult:
    status: str  # APPLIED | DUPLICATE | OUTDATED
    inventory: ResourceInventory
    event_id: uuid.UUID

    def __post_init__(self) -> None:
        RESOURCE_UPDATES.labels(self.status, self.inventory.source or "UNKNOWN").inc()


# ------------------------------------------------------------------ freshness & status
def thresholds(db: Session, hospital_ids: list[uuid.UUID]) -> dict[tuple[uuid.UUID, str], int]:
    """(hospital_id, resource_code) -> max age in minutes, applying hospital overrides."""
    defaults = {r.code: r.default_freshness_minutes for r in db.execute(select(ResourceType)).scalars()}
    out = {(h, code): m for h in hospital_ids for code, m in defaults.items()}
    if hospital_ids:
        for p in db.execute(select(FreshnessPolicy).where(FreshnessPolicy.hospital_id.in_(hospital_ids))).scalars():
            out[(p.hospital_id, p.resource_code)] = p.max_age_minutes
    return out


def availability_status(inv: ResourceInventory, max_age_minutes: int, now: datetime | None = None) -> str:
    if inv.received_at is None:
        return "UNKNOWN"
    now = now or utcnow()
    observed = inv.reported_at or inv.received_at
    if now - observed > timedelta(minutes=max_age_minutes):
        return "STALE"
    if inv.operational_capacity <= 0:
        return "OUT_OF_SERVICE"
    if inv.available > 0:
        return "AVAILABLE"
    if inv.reserved > 0:
        return "RESERVED"
    return "OCCUPIED"


def serialise(inv: ResourceInventory, rtype: ResourceType | None, max_age: int, now: datetime | None = None
              ) -> dict[str, Any]:
    now = now or utcnow()
    observed = inv.reported_at or inv.received_at
    return {
        "resource_code": inv.resource_code, "name": rtype.name if rtype else inv.resource_code,
        "category": rtype.category if rtype else None, "total_capacity": inv.total_capacity,
        "operational_capacity": inv.operational_capacity, "occupied": inv.occupied, "reserved": inv.reserved,
        "out_of_service": inv.out_of_service, "available": inv.available,
        "status": availability_status(inv, max_age, now), "version": inv.version,
        "reported_at": inv.reported_at, "received_at": inv.received_at, "source": inv.source,
        "age_minutes": round((now - observed).total_seconds() / 60, 1) if observed else None,
        "freshness_threshold_minutes": max_age, "verification_status": inv.verification_status,
        "notes": inv.notes,
    }


def inventory_view(db: Session, hospital_id: uuid.UUID) -> list[dict[str, Any]]:
    rows = db.execute(select(ResourceInventory, ResourceType)
                      .join(ResourceType, ResourceType.code == ResourceInventory.resource_code)
                      .where(ResourceInventory.hospital_id == hospital_id)
                      .order_by(ResourceType.sort_order)).all()
    th = thresholds(db, [hospital_id])
    now = utcnow()
    return [serialise(inv, rt, th[(hospital_id, inv.resource_code)], now) for inv, rt in rows]


# ------------------------------------------------------------------ validation
def validate_counts(u: CanonicalUpdate) -> None:
    errors: dict[str, str] = {}
    for f in COUNT_FIELDS:
        v = getattr(u, f)
        if not isinstance(v, int) or isinstance(v, bool):
            errors[f] = "must be an integer"
        elif v < 0:
            errors[f] = "must not be negative"
        elif v > 100_000:
            errors[f] = "is unrealistically large"
    used = None if errors else u.occupied + u.reserved + u.out_of_service
    if used is not None and used > u.total_capacity:
        errors["total_capacity"] = f"occupied + reserved + out_of_service ({used}) exceeds total ({u.total_capacity})"
    derived = None if errors else u.total_capacity - u.out_of_service - u.occupied - u.reserved
    if not errors and u.available is not None and u.available != derived:
        errors["available"] = f"does not match the derived value {derived}; omit it or send {derived}"
    if errors:
        raise ValidationFailed("Resource counts are inconsistent", code="RESOURCE_CONSTRAINT",
                               details={"fields": errors})


# ------------------------------------------------------------------ the engine
def _log_event(db: Session, hospital_id: uuid.UUID, u: CanonicalUpdate, source: str, source_ref: str, status: str,
               *, previous: dict | None = None, version: int | None = None, error: AppError | None = None
               ) -> ResourceEvent:
    ev = ResourceEvent(
        hospital_id=hospital_id, resource_code=u.resource_code, source=source, source_ref=source_ref,
        external_event_id=u.external_event_id, status=status,
        error_code=error.code if error else None, error_message=error.message if error else None,
        payload={f: getattr(u, f) for f in COUNT_FIELDS} | {"notes": u.notes, "available": u.available},
        previous=previous, resulting_version=version, source_timestamp=u.source_timestamp,
    )
    db.add(ev)
    db.flush()
    return ev


def record_rejection(db: Session, hospital_id: uuid.UUID, u: CanonicalUpdate, source: str, source_ref: str,
                     error: AppError) -> None:
    """Persist a rejected update for sync logs (separate transaction from the failed attempt)."""
    db.rollback()
    RESOURCE_UPDATES.labels("REJECTED", source).inc()
    _log_event(db, hospital_id, u, source, source_ref, "REJECTED", error=error)
    db.commit()


def apply_update(db: Session, principal: Principal, hospital: Hospital, u: CanonicalUpdate, *, source: str,
                 commit: bool = True) -> UpdateResult:
    now = utcnow()
    rtype = db.get(ResourceType, u.resource_code)
    if rtype is None or not rtype.is_active:
        raise ValidationFailed(f"Unknown resource type '{u.resource_code}'", code="RESOURCE_TYPE_UNKNOWN")
    validate_counts(u)
    if u.source_timestamp is not None:
        if u.source_timestamp.tzinfo is None:
            raise ValidationFailed("source timestamp must include a timezone", code="TIMESTAMP_NAIVE")
        if u.source_timestamp > now + MAX_CLOCK_SKEW:
            raise ValidationFailed("source timestamp is in the future", code="TIMESTAMP_IN_FUTURE")

    # Ensure the row exists, then take a row lock: concurrent updates to one resource serialise here.
    db.execute(pg_insert(ResourceInventory).values(id=uuid.uuid4(), hospital_id=hospital.id,
                                                   resource_code=u.resource_code)
               .on_conflict_do_nothing(index_elements=["hospital_id", "resource_code"]))
    inv = db.execute(select(ResourceInventory).where(ResourceInventory.hospital_id == hospital.id,
                                                     ResourceInventory.resource_code == u.resource_code)
                     .with_for_update().execution_options(populate_existing=True)).scalar_one()
    source_ref = principal.actor_label

    if u.external_event_id:
        dup = db.execute(select(ResourceEvent.id).where(
            ResourceEvent.hospital_id == hospital.id, ResourceEvent.source == source,
            ResourceEvent.external_event_id == u.external_event_id,
            ResourceEvent.status.in_(("APPLIED", "OUTDATED")))).first()
        if dup:
            ev = _log_event(db, hospital.id, u, source, source_ref, "DUPLICATE", version=inv.version)
            ev.error_message = f"duplicate of event {u.external_event_id}"
            if commit:
                db.commit()
            return UpdateResult("DUPLICATE", inv, ev.id)

    if u.expected_version is not None and u.expected_version != inv.version:
        raise Conflict("The resource was changed by someone else. Reload and try again.", code="VERSION_CONFLICT",
                       details={"current_version": inv.version, "expected_version": u.expected_version})

    previous = {f: getattr(inv, f) for f in COUNT_FIELDS} | {
        "version": inv.version, "reported_at": inv.reported_at.isoformat() if inv.reported_at else None}
    observed = u.source_timestamp or now
    if inv.reported_at is not None and observed < inv.reported_at:
        # Late/out-of-order event: keep the newer state, but log that we saw it.
        ev = _log_event(db, hospital.id, u, source, source_ref, "OUTDATED", previous=previous, version=inv.version)
        if commit:
            db.commit()
        return UpdateResult("OUTDATED", inv, ev.id)

    for f in COUNT_FIELDS:
        setattr(inv, f, getattr(u, f))
    inv.version = (inv.version or 0) + 1 if inv.received_at is not None else 1
    inv.reported_at, inv.received_at, inv.source, inv.reported_by = observed, now, source, source_ref
    inv.notes = u.notes
    db.flush()
    db.refresh(inv)  # pick up generated columns
    ev = _log_event(db, hospital.id, u, source, source_ref, "APPLIED", previous=previous, version=inv.version)
    after = {f: getattr(inv, f) for f in COUNT_FIELDS} | {"available": inv.available, "version": inv.version}
    audit.record(db, action="resource.updated", entity_type="resource_inventory", entity_id=inv.id,
                 principal=principal, hospital_id=hospital.id, before=previous, after=after,
                 meta={"resource_code": u.resource_code, "source": source, "event_id": str(ev.id)})
    max_age = thresholds(db, [hospital.id])[(hospital.id, u.resource_code)]
    emit(db, "resource.updated", {"hospital_id": str(hospital.id), "hospital_name": hospital.name,
                                  **serialise(inv, rtype, max_age, now)},
         hospital_id=hospital.id, district_id=hospital.district_id)
    if commit:
        db.commit()
    return UpdateResult("APPLIED", inv, ev.id)


def set_freshness(db: Session, principal: Principal, hospital: Hospital, resource_code: str,
                  max_age_minutes: int | None) -> None:
    if db.get(ResourceType, resource_code) is None:
        raise ValidationFailed(f"Unknown resource type '{resource_code}'", code="RESOURCE_TYPE_UNKNOWN")
    pol = db.execute(select(FreshnessPolicy).where(FreshnessPolicy.hospital_id == hospital.id,
                                                   FreshnessPolicy.resource_code == resource_code)).scalar_one_or_none()
    before = {"max_age_minutes": pol.max_age_minutes} if pol else None
    if max_age_minutes is None:
        if pol:
            db.delete(pol)
    else:
        if pol is None:
            pol = FreshnessPolicy(hospital_id=hospital.id, resource_code=resource_code, max_age_minutes=max_age_minutes)
            db.add(pol)
        pol.max_age_minutes = max_age_minutes
    audit.record(db, action="freshness.updated", entity_type="freshness_policy", entity_id=resource_code,
                 principal=principal, hospital_id=hospital.id, before=before,
                 after={"max_age_minutes": max_age_minutes})
    db.commit()


def remove_resource(db: Session, principal: Principal, hospital: Hospital, resource_code: str) -> None:
    inv = db.execute(select(ResourceInventory).where(ResourceInventory.hospital_id == hospital.id,
                                                     ResourceInventory.resource_code == resource_code)
                     ).scalar_one_or_none()
    if inv is None:
        raise NotFound("Resource not tracked at this hospital")
    audit.record(db, action="resource.removed", entity_type="resource_inventory", entity_id=inv.id,
                 principal=principal, hospital_id=hospital.id,
                 before={f: getattr(inv, f) for f in COUNT_FIELDS} | {"resource_code": resource_code})
    db.delete(inv)
    db.commit()


def events_page(db: Session, hospital_id: uuid.UUID, *, resource_code: str | None, status: str | None,
                limit: int, offset: int) -> tuple[list[ResourceEvent], int]:
    stmt = select(ResourceEvent).where(ResourceEvent.hospital_id == hospital_id)
    if resource_code:
        stmt = stmt.where(ResourceEvent.resource_code == resource_code)
    if status:
        stmt = stmt.where(ResourceEvent.status == status)
    total = db.execute(select(func.count()).select_from(stmt.subquery())).scalar_one()
    rows = db.execute(stmt.order_by(ResourceEvent.received_at.desc()).limit(limit).offset(offset)).scalars().all()
    return list(rows), total
