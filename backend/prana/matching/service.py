"""Deterministic, explainable hospital matching.

1. Red-flag check (synchronous rules) → emergency guidance.
2. Need → required specialty / services / resources.
3. PostGIS candidate search (verified, active hospitals within radius).
4. Hard filters: every required service offered (not UNAVAILABLE) and every required resource tracked.
5. Road travel time on the J&K OpenStreetMap network (OSRM), one table request for all candidates; a labelled
   straight-line estimate when routing is unavailable.
6. Weighted score with urgency-specific weights (provisional; require clinical/operational validation) and a
   per-factor explanation. For routine care travel time dominates; for emergencies capability and availability
   weigh more. Paid placement does not exist.
7. Real hospitals listed in OpenStreetMap but not on Prana AI are returned separately (``directory``) with road
   travel times and no availability claims.
"""

from __future__ import annotations

import math
import re
import uuid
from dataclasses import dataclass, field
from typing import Any

from geoalchemy2 import Geography
from sqlalchemy import cast, func, select
from sqlalchemy.orm import Session

from ..core.security import utcnow
from ..directory import service as directory
from ..doctors import service as doctors
from ..doctors.models import Doctor, DoctorAssignment, DutyShift
from ..geo import routing
from ..hospitals import publication
from ..hospitals import service as hospitals
from ..hospitals.models import Hospital, HospitalService
from ..hospitals.schemas import HospitalPublic
from ..resources import service as resources
from ..resources.models import ResourceInventory, ResourceType
from . import rules

# Provisional, urgency-specific weights (sum 100) and the travel time at which the travel factor reaches 0.
WEIGHTS_BY_URGENCY = {
    "EMERGENCY": {"capability": 35, "availability": 25, "travel": 25, "specialist": 10, "other": 5},
    "URGENT": {"capability": 35, "availability": 20, "travel": 30, "specialist": 10, "other": 5},
    "ROUTINE": {"capability": 30, "availability": 10, "travel": 45, "specialist": 5, "other": 10},
}
TRAVEL_HORIZON_MIN = {"EMERGENCY": 120, "URGENT": 150, "ROUTINE": 90}
WEIGHTS = WEIGHTS_BY_URGENCY["EMERGENCY"]  # kept for callers that read the default
STATUS_SCORE = {"AVAILABLE": 1.0, "STALE": 0.35, "UNKNOWN": 0.2, "RESERVED": 0.15, "OCCUPIED": 0.1,
                "OUT_OF_SERVICE": 0.0}


@dataclass
class Query:
    lat: float
    lon: float
    need_code: str | None = None
    specialty: str | None = None
    services: list[str] = field(default_factory=list)
    resources: list[str] = field(default_factory=list)
    symptoms_text: str | None = None
    radius_km: float = 75.0
    limit: int = 10


def resolve_need(q: Query) -> tuple[rules.Need | None, list[rules.RedFlag]]:
    flags = rules.detect_red_flags(q.symptoms_text or "")
    code = q.need_code or (flags[0].need if flags else rules.interpret(q.symptoms_text or ""))
    return (rules.NEEDS.get(code) if code else None), flags


def _point(lat: float, lon: float):
    return cast(func.ST_SetSRID(func.ST_MakePoint(lon, lat), 4326), Geography)


def discover(db: Session, q: Query) -> dict[str, Any]:
    need, flags = resolve_need(q)
    specialty = q.specialty or (need.specialty if need else None)
    req_services = sorted(set(q.services) | set(need.services if need else ()))
    req_resources = sorted(set(q.resources) | set(need.resources if need else ()))
    urgency = "EMERGENCY" if flags else (need.urgency if need else "ROUTINE")

    origin = _point(q.lat, q.lon)
    dist = func.ST_Distance(Hospital.location, origin)
    rows = db.execute(select(Hospital, dist.label("meters"))
                      .where(Hospital.verification_status == "VERIFIED", Hospital.is_active.is_(True),
                             func.ST_DWithin(Hospital.location, origin, q.radius_km * 1000))
                      .order_by(dist).limit(200)).all()
    hospitals_by_id = {h.id: (h, m) for h, m in rows}
    ids = list(hospitals_by_id)

    services: dict[uuid.UUID, dict[str, HospitalService]] = {i: {} for i in ids}
    inventory: dict[uuid.UUID, dict[str, ResourceInventory]] = {i: {} for i in ids}
    if ids:
        for hs in db.execute(select(HospitalService).where(HospitalService.hospital_id.in_(ids))).scalars():
            services[hs.hospital_id][hs.service_code] = hs
        for inv in db.execute(select(ResourceInventory).where(ResourceInventory.hospital_id.in_(ids))).scalars():
            inventory[inv.hospital_id][inv.resource_code] = inv
    weights = WEIGHTS_BY_URGENCY[urgency]
    horizon = TRAVEL_HORIZON_MIN[urgency]
    th = resources.thresholds(db, ids)
    rtypes = {r.code: r for r in db.execute(select(ResourceType)).scalars()}
    specialists = _specialists_now(db, ids, specialty) if specialty else {}
    now = utcnow()

    public = {x["id"]: HospitalPublic(**x).model_dump(mode="json")
              for x in hospitals.to_public(db, [h for h, _ in hospitals_by_id.values()])}
    results, excluded, eligible = [], [], []
    for hid, (h, meters) in hospitals_by_id.items():
        missing = [s for s in req_services if s not in services[hid] or services[hid][s].status == "UNAVAILABLE"]
        untracked = [r for r in req_resources if r not in inventory[hid]]
        if missing or untracked:
            excluded.append({"hospital_id": hid, "name": h.name, "missing_services": missing,
                             "missing_resources": untracked})
            continue
        eligible.append((hid, h, meters))
    legs = routing.table((q.lat, q.lon), [(public[hid]["location"]["lat"], public[hid]["location"]["lon"])
                                          for hid, _, _ in eligible])
    for (hid, h, meters), leg in zip(eligible, legs, strict=False):
        road_km, minutes = leg.distance_km, leg.minutes
        res_view = [resources.serialise(inventory[hid][r], rtypes.get(r), th[(hid, r)], now) for r in req_resources]
        f_cap = 1.0 if (req_services or req_resources) else 0.6
        limited = [s for s in req_services if services[hid][s].status == "LIMITED"]
        f_cap -= 0.25 * len(limited) / max(len(req_services), 1)
        f_avail = (sum(STATUS_SCORE[r["status"]] for r in res_view) / len(res_view)) if res_view else 0.6
        f_travel = max(0.0, 1 - minutes / horizon)
        spec = specialists.get(hid)
        f_spec = 0.5 if not specialty else ({"CONFIRMED": 1.0, "SCHEDULED": 0.75, "ON_CALL": 0.55}.get(spec, 0.0))
        f_other = (0.6 if h.is_24x7 else 0) + (0.4 if h.emergency_phone else 0)
        factors = {"capability": f_cap, "availability": f_avail, "travel": f_travel, "specialist": f_spec,
                   "other": f_other}
        score = sum(weights[k] * v for k, v in factors.items())
        results.append({
            "hospital": public[hid], "score": round(score, 1),
            "distance_km": round(meters / 1000, 1), "estimated_road_km": round(road_km, 1),
            "estimated_travel_minutes": int(math.ceil(minutes)), "travel_source": leg.source,
            "factors": {k: {"weight": weights[k], "value": round(v, 2), "points": round(weights[k] * v, 1)}
                        for k, v in factors.items()},
            # Scoring used the full figures above; what leaves the system follows the hospital's publication choices.
            "resources": (shown := publication.filter_resources(res_view, publication.effective(h.publication))),
            "specialist_status": spec or ("NOT_REQUIRED" if not specialty else "NONE"),
            "explanation": _explain(h, req_services, limited, shown, specialty, spec, minutes, leg.source),
        })
    results.sort(key=lambda r: (-r["score"], r["distance_km"]))
    return {
        "emergency": _emergency_block(flags) if flags or urgency == "EMERGENCY" else None,
        "interpreted_need": {"code": need.code, "label": need.label} if need else None,
        "requirements": {"specialty": specialty, "services": req_services, "resources": req_resources,
                         "urgency": urgency},
        "results": results[: q.limit], "excluded_count": len(excluded), "excluded": excluded[:20],
        "radius_km": q.radius_km,
        "directory": _directory(db, q, urgency),
        "routing": {"source": "osrm" if any(r["travel_source"] == "osrm" for r in results) else
                    ("estimate" if results else None),
                    "note": "Road travel times from OpenStreetMap roads, adjusted for hill driving. Estimates only."},
        "method": {"type": "deterministic-rules", "ruleset": rules.RULESET_VERSION,
                   "clinical_review_status": rules.CLINICAL_REVIEW_STATUS, "weights": weights,
                   "urgency": urgency, "travel_horizon_minutes": horizon},
        "disclaimer": ("Prana AI does not diagnose. Rankings use hospital-reported data that may be out of date; "
                       "availability is not a booking. In an emergency call 112 or 108 now."),
    }


DIRECTORY_LIMIT = 8
_NOT_FOR_EMERGENCY = {"CLINIC", "PRIMARY_HEALTH_CENTRE", "NURSING_HOME"}
# Listings whose name says they treat one organ or follow a traditional system: not where to take an emergency.
_SINGLE_SPECIALTY = re.compile(r"\b(eye|netralaya|dental|dentist|unani|ayurved\w*|homoeo\w*|homeo\w*|physio\w*)\b",
                               re.IGNORECASE)
_HIGHER_CENTRES = {"MEDICAL_COLLEGE", "SUPER_SPECIALTY"}


def _directory(db: Session, q: Query, urgency: str) -> list[dict[str, Any]]:
    """Real hospitals from OpenStreetMap that are not on Prana AI, nearest by road. No availability claims."""
    rows = directory.nearby(db, q.lat, q.lon, q.radius_km)
    if urgency == "EMERGENCY":
        # Prefer facilities that can plausibly receive an emergency; keep the rest only if nothing else is near.
        capable = [r for r in rows if r["facility_type"] not in _NOT_FOR_EMERGENCY and r["emergency"] is not False
                   and not _SINGLE_SPECIALTY.search(r["name"] or "")]
        rows = capable or rows
    rows = rows[:40]
    legs = routing.table((q.lat, q.lon), [(r["location"]["lat"], r["location"]["lon"]) for r in rows])
    for r, leg in zip(rows, legs, strict=False):
        r.update(estimated_road_km=leg.distance_km, estimated_travel_minutes=leg.minutes, travel_source=leg.source)
    rows.sort(key=lambda r: r["estimated_travel_minutes"])
    out = rows[:DIRECTORY_LIMIT]
    if urgency == "EMERGENCY" and out and not any(r["facility_type"] in _HIGHER_CENTRES for r in out):
        # Always show the nearest medical college / super-speciality hospital too: some emergencies need one.
        higher = next((r for r in rows[DIRECTORY_LIMIT:] if r["facility_type"] in _HIGHER_CENTRES), None)
        if higher is not None:
            out = out[:-1] + [higher]
    return out


def _specialists_now(db: Session, ids: list[uuid.UUID], specialty: str) -> dict[uuid.UUID, str]:
    if not ids:
        return {}
    now = utcnow()
    rows = db.execute(select(DutyShift).join(Doctor, Doctor.id == DutyShift.doctor_id)
                      .join(DoctorAssignment, (DoctorAssignment.doctor_id == Doctor.id)
                            & (DoctorAssignment.hospital_id == DutyShift.hospital_id)
                            & DoctorAssignment.is_active.is_(True))
                      .where(DutyShift.hospital_id.in_(ids), Doctor.specialty_code == specialty,
                             DutyShift.starts_at <= now, DutyShift.ends_at > now,
                             DutyShift.status != "CANCELLED")).scalars().all()
    by_hosp: dict[uuid.UUID, list[DutyShift]] = {}
    for s in rows:
        by_hosp.setdefault(s.hospital_id, []).append(s)
    out: dict[uuid.UUID, str] = {}
    rank = {"CONFIRMED": 3, "SCHEDULED": 2, "ON_CALL": 1}
    for hid, shifts in by_hosp.items():
        best = None
        for s in shifts:
            st = doctors.current_status([s], now)
            if st["status"] in ("ON_DUTY", "EMERGENCY_COVER"):
                label = "CONFIRMED" if st["confirmed"] else "SCHEDULED"
            elif st["status"] == "ON_CALL":
                label = "ON_CALL"
            else:
                continue
            if best is None or rank[label] > rank[best]:
                best = label
        if best:
            out[hid] = best
    return out


def _explain(h: Hospital, req_services, limited, res_view, specialty, spec, minutes, source="estimate") -> list[str]:
    lines = []
    if req_services:
        lines.append("Offers " + ", ".join(s.replace("_", " ").lower() for s in req_services)
                     + (f" (limited: {', '.join(s.replace('_', ' ').lower() for s in limited)})" if limited else ""))
    for r in res_view:
        if r["status"] == "AVAILABLE":
            count = "" if r.get("counts_hidden") else f"{r['available']} "
            lines.append(f"{r['name']}: {count}reported available, updated {r['age_minutes']:.0f} min ago")
        elif r["status"] == "STALE":
            lines.append(f"{r['name']}: last report is {r['age_minutes']:.0f} min old — may be out of date")
        elif r["status"] == "UNKNOWN":
            lines.append(f"{r['name']}: no current report")
        else:
            lines.append(f"{r['name']}: reported {r['status'].lower().replace('_', ' ')}")
    if specialty:
        lines.append({"CONFIRMED": "Specialist on duty (confirmed by hospital)",
                      "SCHEDULED": "Specialist scheduled on duty (not yet confirmed)",
                      "ON_CALL": "Specialist on call"}.get(spec, "No specialist on duty reported right now"))
    lines.append(f"About {int(math.ceil(minutes))} min by road" + (" (road route, estimate)" if source == "osrm"
                                                                     else " (straight-line estimate)"))
    if h.is_24x7:
        lines.append("Open 24×7")
    return lines


def _emergency_block(flags: list[rules.RedFlag]) -> dict[str, Any]:
    return {"call": ["112", "108"], "title": "This may be an emergency",
            "messages": [f.message for f in flags] or ["If this is an emergency, call 112 or 108 now."],
            "red_flags": [f.code for f in flags],
            "advice": "Call 112 or 108 now. Do not wait for hospital confirmation. "
                      "If it is safe, go to the nearest emergency department."}
