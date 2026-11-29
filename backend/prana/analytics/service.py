"""Aggregated capacity analytics for district/state authorities and hospitals.

Privacy rule: nothing here reads patient tables except referral COUNTS. No identifiers leave this module.
"No data" (UNKNOWN/STALE) is always reported separately from "none available".
"""

from __future__ import annotations

import csv
import io
import uuid
from datetime import timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.errors import NotFound, PermissionDenied
from ..core.rbac import Perm, Principal
from ..core.security import utcnow
from ..doctors import service as doctors
from ..doctors.models import DoctorAssignment, DutyShift
from ..geo.models import District
from ..hospitals.models import Hospital
from ..hospitals.service import coords
from ..integrations import service as integrations
from ..integrations.models import IntegrationClient
from ..referrals.models import ReferralRequest
from ..resources import service as resources
from ..resources.models import ResourceEvent, ResourceInventory, ResourceSnapshot, ResourceType

SHORTAGE_RATIO = 0.10


# ------------------------------------------------------------------ scope
def allowed_district_ids(db: Session, principal: Principal, state_code: str = "JK") -> set[uuid.UUID]:
    if principal.is_platform_admin() or state_code in principal.state_codes():
        return set(db.execute(select(District.id).where(District.state_code == state_code)).scalars())
    if principal.has(Perm.ANALYTICS_DISTRICT):
        return principal.district_ids()
    raise PermissionDenied("Analytics access requires an authority role")


def require_state(principal: Principal, state_code: str) -> None:
    if not (principal.is_platform_admin() or state_code in principal.state_codes()):
        raise PermissionDenied("State-level analytics require a state authority role")


def require_district(db: Session, principal: Principal, district_id: uuid.UUID) -> District:
    d = db.get(District, district_id)
    if d is None:
        raise NotFound("District not found")
    if district_id not in allowed_district_ids(db, principal, d.state_code):
        raise NotFound("District not found")
    return d


# ------------------------------------------------------------------ core aggregation
def _hospital_rows(db: Session, district_ids: set[uuid.UUID]) -> list[Hospital]:
    if not district_ids:
        return []
    return list(db.execute(select(Hospital).where(Hospital.district_id.in_(district_ids),
                                                  Hospital.is_active.is_(True))).scalars())


def _aggregate(db: Session, hospitals: list[Hospital]) -> dict[str, Any]:
    verified = [h for h in hospitals if h.verification_status == "VERIFIED"]
    ids = [h.id for h in verified]
    th = resources.thresholds(db, ids)
    rtypes = {r.code: r for r in db.execute(select(ResourceType).order_by(ResourceType.sort_order)).scalars()}
    now = utcnow()
    by_type: dict[str, dict[str, Any]] = {}
    per_hospital: dict[uuid.UUID, dict[str, Any]] = {h.id: {"fresh": 0, "stale": 0, "last_report": None,
                                                            "shortages": []} for h in verified}
    if ids:
        for inv in db.execute(select(ResourceInventory).where(ResourceInventory.hospital_id.in_(ids))).scalars():
            status = resources.availability_status(inv, th[(inv.hospital_id, inv.resource_code)], now)
            t = by_type.setdefault(inv.resource_code, {
                "resource_code": inv.resource_code, "name": rtypes[inv.resource_code].name,
                "category": rtypes[inv.resource_code].category, "is_critical": rtypes[inv.resource_code].is_critical,
                "hospitals_reporting": 0, "hospitals_stale_or_unknown": 0, "total_capacity": 0,
                "operational_capacity": 0, "occupied": 0, "reserved": 0, "available": 0})
            ph = per_hospital[inv.hospital_id]
            if status in ("STALE", "UNKNOWN"):
                t["hospitals_stale_or_unknown"] += 1
                ph["stale"] += 1
            else:
                t["hospitals_reporting"] += 1
                ph["fresh"] += 1
                for k in ("total_capacity", "operational_capacity", "occupied", "reserved", "available"):
                    t[k] += getattr(inv, k)
                if rtypes[inv.resource_code].is_critical and inv.operational_capacity > 0 and \
                        inv.available / inv.operational_capacity <= SHORTAGE_RATIO:
                    ph["shortages"].append(inv.resource_code)
            if inv.received_at and (ph["last_report"] is None or inv.received_at > ph["last_report"]):
                ph["last_report"] = inv.received_at
    for t in by_type.values():
        t["occupancy_pct"] = round(100 * t["occupied"] / t["operational_capacity"], 1) if t["operational_capacity"] \
            else None
    on_duty = 0
    if ids:
        shifts = db.execute(select(DutyShift).join(DoctorAssignment, (DoctorAssignment.doctor_id == DutyShift.doctor_id)
                                                   & (DoctorAssignment.hospital_id == DutyShift.hospital_id)
                                                   & DoctorAssignment.is_active.is_(True))
                            .where(DutyShift.hospital_id.in_(ids), DutyShift.starts_at <= now, DutyShift.ends_at > now,
                                   DutyShift.status != "CANCELLED")).scalars().all()
        doctors_on = {(s.hospital_id, s.doctor_id) for s in shifts
                      if doctors.current_status([s], now)["status"] in ("ON_DUTY", "EMERGENCY_COVER")}
        on_duty = len(doctors_on)
    tracked = sum(p["fresh"] + p["stale"] for p in per_hospital.values())
    fresh = sum(p["fresh"] for p in per_hospital.values())
    return {
        "hospitals": {"total": len(hospitals), "verified": len(verified),
                      "by_status": _count_by(hospitals, "verification_status"),
                      "reporting_fresh": sum(1 for p in per_hospital.values() if p["fresh"] and not p["stale"]),
                      "reporting_partially_stale": sum(1 for p in per_hospital.values() if p["fresh"] and p["stale"]),
                      "not_reporting": sum(1 for p in per_hospital.values() if not p["fresh"])},
        "resources": list(sorted(by_type.values(), key=lambda t: rtypes[t["resource_code"]].sort_order)),
        "data_freshness_pct": round(100 * fresh / tracked, 1) if tracked else None,
        "doctors_on_duty": on_duty,
        "per_hospital": per_hospital,
    }


def _count_by(rows, attr) -> dict[str, int]:
    out: dict[str, int] = {}
    for r in rows:
        out[getattr(r, attr)] = out.get(getattr(r, attr), 0) + 1
    return out


def _integration_summary(db: Session, hospital_ids: list[uuid.UUID]) -> dict[str, int]:
    if not hospital_ids:
        return {}
    clients = db.execute(select(IntegrationClient).where(IntegrationClient.hospital_id.in_(hospital_ids))
                         ).scalars().all()
    out: dict[str, int] = {}
    for c in integrations.health(db, list(clients)):
        out[c["health"]] = out.get(c["health"], 0) + 1
    return out


def _referral_counts(db: Session, hospital_ids: list[uuid.UUID], hours: int = 24) -> dict[str, int]:
    if not hospital_ids:
        return {}
    since = utcnow() - timedelta(hours=hours)
    rows = db.execute(select(ReferralRequest.status, func.count()).where(
        ReferralRequest.hospital_id.in_(hospital_ids), ReferralRequest.created_at >= since)
        .group_by(ReferralRequest.status)).all()
    return {s: n for s, n in rows}


# ------------------------------------------------------------------ views
def state_overview(db: Session, principal: Principal, state_code: str) -> dict[str, Any]:
    require_state(principal, state_code)
    districts = list(db.execute(select(District).where(District.state_code == state_code)
                                .order_by(District.division, District.name)).scalars())
    hospitals = _hospital_rows(db, {d.id for d in districts})
    agg = _aggregate(db, hospitals)
    by_district = []
    for d in districts:
        dh = [h for h in hospitals if h.district_id == d.id]
        da = _aggregate(db, dh)
        icu = next((r for r in da["resources"] if r["resource_code"] == "ICU_BED"), None)
        by_district.append({"district_id": d.id, "code": d.code, "name": d.name, "division": d.division,
                            "hospitals_verified": da["hospitals"]["verified"],
                            "not_reporting": da["hospitals"]["not_reporting"],
                            "data_freshness_pct": da["data_freshness_pct"],
                            "icu_available": icu["available"] if icu else None,
                            "icu_operational": icu["operational_capacity"] if icu else None,
                            "shortage_hospitals": sum(1 for p in da["per_hospital"].values() if p["shortages"])})
    verified_ids = [h.id for h in hospitals if h.verification_status == "VERIFIED"]
    agg.pop("per_hospital")
    return {"state_code": state_code, "generated_at": utcnow(), **agg, "districts": by_district,
            "integrations": _integration_summary(db, verified_ids),
            "referrals_24h": _referral_counts(db, verified_ids)}


def district_overview(db: Session, principal: Principal, district_id: uuid.UUID) -> dict[str, Any]:
    d = require_district(db, principal, district_id)
    hospitals = _hospital_rows(db, {d.id})
    agg = _aggregate(db, hospitals)
    per = agg.pop("per_hospital")
    pts = coords(db, [h.id for h in hospitals])
    now = utcnow()
    rows = []
    for h in sorted(hospitals, key=lambda x: x.name):
        p = per.get(h.id, {"fresh": 0, "stale": 0, "last_report": None, "shortages": []})
        rows.append({"hospital_id": h.id, "code": h.code, "name": h.name, "hospital_type": h.hospital_type,
                     "verification_status": h.verification_status, "is_synthetic": h.is_synthetic,
                     "location": {"lat": pts[h.id][0], "lon": pts[h.id][1]},
                     "resources_fresh": p["fresh"], "resources_stale": p["stale"],
                     "last_report_minutes_ago": round((now - p["last_report"]).total_seconds() / 60)
                     if p["last_report"] else None, "shortages": p["shortages"]})
    ids = [h.id for h in hospitals if h.verification_status == "VERIFIED"]
    return {"district": {"id": d.id, "code": d.code, "name": d.name, "division": d.division},
            "generated_at": now, **agg, "hospitals_detail": rows,
            "integrations": _integration_summary(db, ids), "referrals_24h": _referral_counts(db, ids)}


def shortages(db: Session, principal: Principal, state_code: str) -> dict[str, Any]:
    ds = allowed_district_ids(db, principal, state_code)
    hospitals = _hospital_rows(db, ds)
    verified = [h for h in hospitals if h.verification_status == "VERIFIED"]
    ids = [h.id for h in verified]
    th = resources.thresholds(db, ids)
    rtypes = {r.code: r for r in db.execute(select(ResourceType)).scalars()}
    dnames = {d.id: d.name for d in db.execute(select(District).where(District.id.in_(ds))).scalars()}
    now = utcnow()
    out, no_data = [], []
    if ids:
        hmap = {h.id: h for h in verified}
        for inv in db.execute(select(ResourceInventory).where(ResourceInventory.hospital_id.in_(ids))).scalars():
            rt = rtypes[inv.resource_code]
            if not rt.is_critical:
                continue
            st = resources.availability_status(inv, th[(inv.hospital_id, inv.resource_code)], now)
            h = hmap[inv.hospital_id]
            base = {"hospital_id": h.id, "hospital": h.name, "district": dnames[h.district_id],
                    "resource_code": inv.resource_code, "resource": rt.name}
            if st in ("STALE", "UNKNOWN"):
                no_data.append(base | {"status": st, "last_report": inv.received_at})
            elif inv.operational_capacity > 0 and inv.available / inv.operational_capacity <= SHORTAGE_RATIO:
                out.append(base | {"status": st, "available": inv.available,
                                   "operational_capacity": inv.operational_capacity,
                                   "severity": "CRITICAL" if inv.available == 0 else "LOW"})
    out.sort(key=lambda r: (r["severity"] != "CRITICAL", r["district"], r["hospital"]))
    return {"generated_at": now, "threshold_ratio": SHORTAGE_RATIO, "shortages": out, "no_data": no_data}


def trends(db: Session, principal: Principal, *, state_code: str, district_id: uuid.UUID | None,
           hospital_id: uuid.UUID | None, resource_code: str, hours: int) -> dict[str, Any]:
    since = utcnow() - timedelta(hours=hours)
    stmt = select(ResourceSnapshot.bucket, func.sum(ResourceSnapshot.operational_capacity),
                  func.sum(ResourceSnapshot.occupied), func.sum(ResourceSnapshot.available),
                  func.count().filter(ResourceSnapshot.is_stale)).where(
        ResourceSnapshot.resource_code == resource_code, ResourceSnapshot.bucket >= since)
    if hospital_id:
        h = db.get(Hospital, hospital_id)
        if h is None:
            raise NotFound("Hospital not found")
        if not (principal.can_on_hospital(Perm.ANALYTICS_HOSPITAL, hospital_id)
                or h.district_id in allowed_district_ids(db, principal, h.state_code)):
            raise NotFound("Hospital not found")
        stmt = stmt.where(ResourceSnapshot.hospital_id == hospital_id)
    elif district_id:
        require_district(db, principal, district_id)
        stmt = stmt.where(ResourceSnapshot.district_id == district_id)
    else:
        stmt = stmt.where(ResourceSnapshot.district_id.in_(allowed_district_ids(db, principal, state_code)))
    rows = db.execute(stmt.group_by(ResourceSnapshot.bucket).order_by(ResourceSnapshot.bucket)).all()
    return {"resource_code": resource_code, "hours": hours,
            "points": [{"bucket": b, "operational_capacity": int(oc or 0), "occupied": int(o or 0),
                        "available": int(a or 0), "stale_hospitals": int(s or 0)} for b, oc, o, a, s in rows]}


def take_snapshot(db: Session) -> int:
    """Hourly roll-up written by the worker (idempotent per bucket)."""
    from sqlalchemy.dialects.postgresql import insert as pg_insert

    now = utcnow()
    bucket = now.replace(minute=0, second=0, microsecond=0)
    rows = db.execute(select(ResourceInventory, Hospital.district_id).join(
        Hospital, Hospital.id == ResourceInventory.hospital_id).where(Hospital.verification_status == "VERIFIED")).all()
    th = resources.thresholds(db, list({inv.hospital_id for inv, _ in rows}))
    values = [{"bucket": bucket, "hospital_id": inv.hospital_id, "resource_code": inv.resource_code,
               "district_id": did, "total_capacity": inv.total_capacity,
               "operational_capacity": inv.operational_capacity, "occupied": inv.occupied, "available": inv.available,
               "is_stale": resources.availability_status(inv, th[(inv.hospital_id, inv.resource_code)], now)
               in ("STALE", "UNKNOWN")} for inv, did in rows]
    if values:
        stmt = pg_insert(ResourceSnapshot).values(values)
        db.execute(stmt.on_conflict_do_update(index_elements=["bucket", "hospital_id", "resource_code"], set_={
            k: stmt.excluded[k] for k in ("total_capacity", "operational_capacity", "occupied", "available",
                                          "is_stale")}))
    db.commit()
    return len(values)


def hospital_analytics(db: Session, principal: Principal, hospital_id: uuid.UUID) -> dict[str, Any]:
    from ..core.tenancy import authorize_hospital

    h = authorize_hospital(db, principal, hospital_id, Perm.ANALYTICS_HOSPITAL)
    agg = _aggregate(db, [h])
    agg.pop("per_hospital")
    events = dict(db.execute(select(ResourceEvent.status, func.count()).where(
        ResourceEvent.hospital_id == h.id, ResourceEvent.received_at >= utcnow() - timedelta(days=7))
        .group_by(ResourceEvent.status)).all())
    return {"hospital_id": h.id, **agg, "referrals_7d": _referral_counts(db, [h.id], 24 * 7),
            "update_events_7d": events}


def export_csv(overview: dict[str, Any]) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["district", "division", "verified_hospitals", "not_reporting", "data_freshness_pct",
                "icu_available", "icu_operational", "hospitals_with_shortage"])
    for d in overview["districts"]:
        w.writerow([d["name"], d["division"], d["hospitals_verified"], d["not_reporting"], d["data_freshness_pct"],
                    d["icu_available"], d["icu_operational"], d["shortage_hospitals"]])
    return buf.getvalue()

