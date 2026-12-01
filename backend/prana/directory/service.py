"""Real hospitals listed from OpenStreetMap (ODbL, © OpenStreetMap contributors).

They are shown to patients as "listed, not connected to Prana AI": name, location, phone if mapped, road travel
time. No availability is ever implied for them.
"""

from __future__ import annotations

import json
import re
import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from ..audit import service as audit
from ..geo.models import District
from .models import DirectoryFacility

ATTRIBUTION = "© OpenStreetMap contributors"
LINK_RADIUS_M = 250  # a listing this close to an onboarded (non-synthetic) hospital is treated as that hospital

# Type hints from the name. Order matters: the first match wins. These only label a listing; they never decide care.
TYPE_PATTERNS: tuple[tuple[str, str], ...] = (
    (r"medical college|\bgmc\b|\bskims\b|institute of medical|\baiims\b", "MEDICAL_COLLEGE"),
    (r"super ?speciality|super ?specialty", "SUPER_SPECIALTY"),
    (r"sub[- ]?district hospital|\bsdh\b", "SUB_DISTRICT_HOSPITAL"),
    (r"district hospital|\bdh\b", "DISTRICT_HOSPITAL"),
    (r"community health|\bchc\b", "COMMUNITY_HEALTH_CENTRE"),
    (r"primary health|\bphc\b|health centre|health center|dispensary", "PRIMARY_HEALTH_CENTRE"),
    (r"nursing home", "NURSING_HOME"),
    (r"clinic|polyclinic", "CLINIC"),
    (r"military|army|\bbsf\b|\bcrpf\b|command hospital|base hospital", "ARMED_FORCES"),
)
SKIP = re.compile(r"veterinar|animal|pet |\bvet\b", re.I)
FEATURE_SEP = "\x1e"


@dataclass
class ImportResult:
    imported: int = 0
    updated: int = 0
    deactivated: int = 0
    skipped_unnamed: int = 0
    skipped_outside: int = 0
    skipped_other: int = 0
    linked: int = 0


def facility_type(name: str, tags: dict[str, Any]) -> str:
    low = name.lower()
    for pat, kind in TYPE_PATTERNS:
        if re.search(pat, low):
            return kind
    return "HOSPITAL"


def _ownership(tags: dict[str, Any]) -> str | None:
    op = " ".join(str(tags.get(k, "")) for k in ("operator:type", "operator", "ownership")).lower()
    if any(w in op for w in ("government", "public", "govt", "state", "national")):
        return "PUBLIC"
    if any(w in op for w in ("private", "trust", "charit", "ngo", "religious")):
        return "PRIVATE"
    return None


def _address(t: dict[str, Any]) -> str | None:
    parts = [t.get("addr:full")] if t.get("addr:full") else [
        t.get("addr:housenumber"), t.get("addr:street"), t.get("addr:suburb"), t.get("addr:city"),
        t.get("addr:postcode")]
    s = ", ".join(str(p) for p in parts if p)
    return s[:300] or None


def _phone(t: dict[str, Any]) -> str | None:
    raw = t.get("phone") or t.get("contact:phone") or t.get("emergency:phone")
    return str(raw).split(";")[0].strip()[:40] if raw else None


def _read_seq(path: str):
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip().lstrip(FEATURE_SEP)
            if line:
                yield json.loads(line)


def _norm_district(name: str) -> str:
    return re.sub(r"\s+district$", "", (name or "").strip().lower())


def load_district_polygons(db: Session, path: str) -> int:
    """Put J&K district boundaries into a temp table (district_id, geom). Level 5 preferred, else level 6."""
    ours = {d.name.lower(): d.id for d in db.execute(select(District).where(District.state_code == "JK")).scalars()}
    best: dict[uuid.UUID, tuple[int, dict]] = {}
    for f in _read_seq(path):
        p = f.get("properties", {})
        n = _norm_district(p.get("name:en") or p.get("name") or "")
        if n not in ours or f.get("geometry", {}).get("type") not in ("Polygon", "MultiPolygon"):
            continue
        rank = {"5": 0, "6": 1}.get(str(p.get("admin_level")), 9)
        did = ours[n]
        if did not in best or rank < best[did][0]:
            best[did] = (rank, f["geometry"])
    db.execute(text("CREATE TEMP TABLE IF NOT EXISTS _jk_districts (district_id uuid, geom geometry) ON COMMIT DROP"))
    db.execute(text("TRUNCATE _jk_districts"))
    for did, (_, geom) in best.items():
        db.execute(text("INSERT INTO _jk_districts VALUES (:d, ST_SetSRID(ST_GeomFromGeoJSON(:g), 4326))"),
                   {"d": did, "g": json.dumps(geom)})
    return len(best)


def import_osm(db: Session, hospitals_path: str, districts_path: str) -> ImportResult:
    res = ImportResult()
    if load_district_polygons(db, districts_path) == 0:
        raise ValueError("No J&K district boundaries found in the districts file")
    seen: set[str] = set()
    for f in _read_seq(hospitals_path):
        p = f.get("properties", {})
        ref = str(f.get("id") or p.get("@id") or "")
        tags = {k: v for k, v in p.items() if not k.startswith("@")}
        name = (tags.get("name:en") or tags.get("name") or "").strip()
        if not ref:
            res.skipped_other += 1
            continue
        if not name:
            res.skipped_unnamed += 1
            continue
        if SKIP.search(name) or str(tags.get("healthcare", "")) in ("veterinary",):
            res.skipped_other += 1
            continue
        row = db.execute(text("""
            WITH g AS (SELECT ST_PointOnSurface(ST_SetSRID(ST_GeomFromGeoJSON(:geom), 4326)) AS pt)
            SELECT d.district_id, ST_Y(g.pt), ST_X(g.pt) FROM g JOIN _jk_districts d ON ST_Contains(d.geom, g.pt)
            LIMIT 1"""), {"geom": json.dumps(f["geometry"])}).first()
        if row is None:
            res.skipped_outside += 1  # outside J&K (bounding-box margin, Ladakh, across the LoC, Himachal, Punjab)
            continue
        district_id, lat, lon = row
        seen.add(ref)
        point = func.ST_SetSRID(func.ST_MakePoint(lon, lat), 4326)
        emergency = {"yes": True, "no": False}.get(str(tags.get("emergency", "")).lower())
        values = dict(name=name[:200], facility_type=facility_type(name, tags), ownership=_ownership(tags),
                      district_id=district_id, address=_address(tags), phone=_phone(tags),
                      website=(str(tags.get("website") or tags.get("contact:website") or "")[:300] or None),
                      emergency=emergency, tags={k: str(v)[:200] for k, v in list(tags.items())[:40]}, is_active=True)
        existing = db.execute(select(DirectoryFacility).where(DirectoryFacility.source_ref == ref)).scalar_one_or_none()
        if existing is None:
            db.add(DirectoryFacility(source="OSM", source_ref=ref, location=point, **values))
            res.imported += 1
        else:
            for k, v in values.items():
                setattr(existing, k, v)
            existing.location, existing.imported_at = point, func.now()
            res.updated += 1
    db.flush()
    stale = db.execute(select(DirectoryFacility).where(DirectoryFacility.source == "OSM",
                                                       DirectoryFacility.is_active.is_(True))).scalars().all()
    for d in stale:
        if d.source_ref not in seen:
            d.is_active = False
            res.deactivated += 1
    res.linked = link_to_hospitals(db)
    audit.record(db, action="directory.imported", entity_type="directory", actor_type="SYSTEM",
                 meta={"source": "OSM", **res.__dict__})
    db.commit()
    return res


def link_to_hospitals(db: Session) -> int:
    """Listings sitting on an onboarded, real (non-synthetic) hospital are represented by that hospital."""
    r = db.execute(text("""
        UPDATE directory_facilities f SET linked_hospital_id = h.id
        FROM hospitals h
        WHERE h.is_synthetic = false AND h.is_active AND f.linked_hospital_id IS NULL
          AND ST_DWithin(f.location, h.location, :m)"""), {"m": LINK_RADIUS_M})
    return r.rowcount or 0


def nearby(db: Session, lat: float, lon: float, radius_km: float, limit: int = 60) -> list[dict[str, Any]]:
    origin = func.ST_SetSRID(func.ST_MakePoint(lon, lat), 4326)
    dist = func.ST_Distance(DirectoryFacility.location, func.Geography(origin))
    rows = db.execute(select(DirectoryFacility, dist.label("m"), func.ST_Y(func.Geometry(DirectoryFacility.location)),
                             func.ST_X(func.Geometry(DirectoryFacility.location)), District.name)
                      .join(District, District.id == DirectoryFacility.district_id)
                      .where(DirectoryFacility.is_active.is_(True), DirectoryFacility.linked_hospital_id.is_(None),
                             func.ST_DWithin(DirectoryFacility.location, func.Geography(origin), radius_km * 1000))
                      .order_by(dist).limit(limit)).all()
    # The same hospital is sometimes mapped twice (a point and a building outline): keep the nearer one.
    kept: list = []
    for row in rows:
        f, m, la, lo, _ = row
        key = re.sub(r"[^a-z]", "", f.name.lower())
        if any(re.sub(r"[^a-z]", "", k[0].name.lower()) == key
               and abs(k[2] - la) < 0.005 and abs(k[3] - lo) < 0.006 for k in kept):
            continue
        kept.append(row)
    rows = kept
    return [{"id": f.id, "name": f.name, "facility_type": f.facility_type, "ownership": f.ownership,
             "district": dname, "address": f.address, "phone": f.phone, "website": f.website,
             "emergency": f.emergency, "location": {"lat": round(la, 6), "lon": round(lo, 6)},
             "distance_km": round(m / 1000, 1), "source": "OpenStreetMap", "source_ref": f.source_ref,
             "attribution": ATTRIBUTION} for f, m, la, lo, dname in rows]


def listing(db: Session, facility_id: uuid.UUID) -> dict[str, Any]:
    from ..core.errors import NotFound
    from ..hospitals.models import Hospital

    row = db.execute(select(DirectoryFacility, func.ST_Y(func.Geometry(DirectoryFacility.location)),
                            func.ST_X(func.Geometry(DirectoryFacility.location)), District)
                     .join(District, District.id == DirectoryFacility.district_id)
                     .where(DirectoryFacility.id == facility_id, DirectoryFacility.is_active.is_(True))).first()
    if row is None:
        raise NotFound("Listing not found")
    f, lat, lon, d = row
    pending = db.execute(select(Hospital.id).where(Hospital.claimed_directory_id == f.id,
                                                   Hospital.verification_status.in_(("PENDING", "UNDER_REVIEW")))
                         ).first()
    return {"id": f.id, "name": f.name, "facility_type": f.facility_type, "ownership": f.ownership,
            "district": {"code": d.code, "name": d.name}, "address": f.address, "phone": f.phone,
            "website": f.website, "location": {"lat": round(lat, 6), "lon": round(lon, 6)},
            "source": "OpenStreetMap", "source_ref": f.source_ref, "attribution": ATTRIBUTION,
            "claim_status": "LINKED" if f.linked_hospital_id else ("PENDING" if pending else "CLAIMABLE")}


def stats(db: Session) -> dict[str, Any]:
    total = db.execute(select(func.count()).select_from(DirectoryFacility)
                       .where(DirectoryFacility.is_active.is_(True))).scalar_one()
    linked = db.execute(select(func.count()).select_from(DirectoryFacility)
                        .where(DirectoryFacility.is_active.is_(True), DirectoryFacility.linked_hospital_id.is_not(None))
                        ).scalar_one()
    last = db.execute(select(func.max(DirectoryFacility.imported_at))).scalar_one()
    return {"listed": total, "linked_to_platform": linked, "last_import": last, "attribution": ATTRIBUTION}

