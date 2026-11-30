"""Real hospitals listed from OpenStreetMap (ODbL, © OpenStreetMap contributors), corrected from official sources.

They are shown to patients as "listed, not connected to Prana AI": name, location, phone if known, road travel
time. No availability is ever implied for them.

Import (``import_osm``):

* one listing per OpenStreetMap element: osmium exports a closed way twice (line ``w<id>`` and area ``a<2*id>``),
  so both map to ``w<id>``;
* the same facility mapped as several elements (a point and a building outline with the same name within
  ``DUPLICATE_RADIUS_M``) is listed once: the other rows stay, inactive, with ``merged_into_id`` set, so every
  OSM element remains traceable and re-imports are idempotent;
* then the curated dataset (``curated_jk.py``) is applied: verified names, types, phones and websites with their
  sources, merges the importer cannot infer, listings to hide, and facilities missing from OpenStreetMap.
"""

from __future__ import annotations

import json
import math
import re
import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from ..audit import service as audit
from ..geo.models import District
from .curated_jk import DATASET_VERSION, Curated
from .models import DirectoryFacility

ATTRIBUTION = "© OpenStreetMap contributors"
CURATED_ATTRIBUTION = "Location and details from official sources, checked by Prana AI"
LINK_RADIUS_M = 250  # a listing this close to an onboarded (non-synthetic) hospital is treated as that hospital
DUPLICATE_RADIUS_M = 150  # same name, different OSM elements, this close: one facility

FACILITY_TYPES = ("MEDICAL_COLLEGE", "SUPER_SPECIALTY", "DISTRICT_HOSPITAL", "SUB_DISTRICT_HOSPITAL",
                  "COMMUNITY_HEALTH_CENTRE", "PRIMARY_HEALTH_CENTRE", "NURSING_HOME", "CLINIC", "ARMED_FORCES",
                  "HOSPITAL")
OWNERSHIPS = ("PUBLIC", "PRIVATE", "TRUST")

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
# Parts of a hospital mapped as if they were one, and facilities that are not open yet.
NOT_A_FACILITY = re.compile(r"under construction|^(casualty|emergency|entrance|gate|main gate)$"
                            r"|\b(hospital gate|gate entrance|main entrance|entrance gate)$", re.I)
NOT_OPEN_KEYS = ("construction", "disused:amenity", "abandoned:amenity", "demolished:amenity")
FEATURE_SEP = "\x1e"
# OSM spellings of district names that differ from ours. Without "bandipore" the importer fell back to the smaller
# Bandipora *tehsil* polygon and dropped every hospital elsewhere in the district (Gurez, Sonawari, Hajin).
DISTRICT_ALIASES = {"bandipore": "bandipora", "baramula": "baramulla", "badgam": "budgam", "punch": "poonch",
                    "shupiyan": "shopian", "kishtawar": "kishtwar", "rajauri": "rajouri"}


@dataclass
class ImportResult:
    imported: int = 0
    updated: int = 0
    deactivated: int = 0
    merged: int = 0  # listings folded into another listing of the same facility
    skipped_unnamed: int = 0
    skipped_outside: int = 0
    skipped_other: int = 0
    linked: int = 0
    curated: int = 0  # listings with verified details from official sources
    curated_added: int = 0  # listings that exist only in the curated dataset
    curated_hidden: int = 0
    curated_missing: list[str] = field(default_factory=list)  # curated keys whose OSM elements were not found


def facility_type(name: str, tags: dict[str, Any]) -> str:
    low = name.lower()
    for pat, kind in TYPE_PATTERNS:
        if re.search(pat, low):
            return kind
    return "HOSPITAL"


def canonical_ref(raw: str) -> str:
    """osmium's area id to the OpenStreetMap element: a<2n> is way n, a<2n+1> is relation n."""
    if raw[:1] == "a" and raw[1:].isdigit():
        n = int(raw[1:])
        return f"w{n // 2}" if n % 2 == 0 else f"r{n // 2}"
    return raw


def name_key(name: str) -> str:
    low = name.lower().replace("&", " and ").replace("centre", "center")
    return re.sub(r"[^a-z0-9]", "", low)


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


def clean_phone(raw: Any) -> str | None:
    """A mapped phone as a dialable number, or None when it cannot be this facility's own line."""
    if not raw:
        return None
    s = str(raw).split(";")[0].strip()
    digits = re.sub(r"\D", "", s)
    if len(digits) < 8:
        return None  # service codes (102, 108, 109) or a number without its STD code
    if not s.startswith("+") and len(digits) == 10 and digits[0] in "12345" and not digits.startswith(("1800", "1860")):
        return "0" + digits  # an STD landline mapped without the trunk 0 ("1954220800") cannot be dialled as is
    return s[:40]


def _phone(t: dict[str, Any]) -> str | None:
    return clean_phone(t.get("phone") or t.get("contact:phone") or t.get("emergency:phone"))


def _read_seq(path: str):
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip().lstrip(FEATURE_SEP)
            if line:
                yield json.loads(line)


def _norm_district(name: str) -> str:
    n = re.sub(r"\s+district$", "", (name or "").strip().lower())
    return DISTRICT_ALIASES.get(n, n)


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


@dataclass
class _Record:
    ref: str
    name: str
    tags: dict[str, Any]
    district_id: uuid.UUID
    lat: float
    lon: float
    is_way: bool

    @property
    def richness(self) -> int:
        keys = ("phone", "contact:phone", "website", "contact:website", "addr:full", "addr:street", "emergency",
                "operator", "operator:type", "wikidata")
        return sum(1 for k in keys if self.tags.get(k))


def _features(path: str, res: ImportResult) -> dict[str, dict]:
    """One feature per OSM element; for a closed way exported twice, keep the area (its point lies inside)."""
    out: dict[str, dict] = {}
    for f in _read_seq(path):
        raw = str(f.get("id") or f.get("properties", {}).get("@id") or "")
        if not raw:
            res.skipped_other += 1
            continue
        ref = canonical_ref(raw)
        area = f.get("geometry", {}).get("type") in ("Polygon", "MultiPolygon")
        prev = out.get(ref)
        if prev is None or (area and not prev["area"]):
            out[ref] = {"feature": f, "area": area}
    return out


def _meters(a: _Record, b: _Record) -> float:
    dlat = math.radians(b.lat - a.lat)
    dlon = math.radians(b.lon - a.lon) * math.cos(math.radians((a.lat + b.lat) / 2))
    return 6_371_000 * math.hypot(dlat, dlon)


def _clusters(records: list[_Record]) -> list[list[_Record]]:
    """Group records that are the same facility (same name, within DUPLICATE_RADIUS_M); the keeper comes first."""
    parent = list(range(len(records)))

    def root(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    by_key: dict[str, list[int]] = {}
    for i, r in enumerate(records):
        by_key.setdefault(name_key(r.name), []).append(i)
    for idx in by_key.values():
        for x, i in enumerate(idx):
            for j in idx[x + 1:]:
                if _meters(records[i], records[j]) <= DUPLICATE_RADIUS_M:
                    parent[root(i)] = root(j)
    groups: dict[int, list[_Record]] = {}
    for i, r in enumerate(records):
        groups.setdefault(root(i), []).append(r)
    # Keeper: the element with the most detail, then a building outline over a point, then the lowest id.
    return [sorted(g, key=lambda r: (-r.richness, not r.is_way, r.ref)) for g in groups.values()]


def _referenced_ids(db: Session) -> set[uuid.UUID]:
    from ..hospitals.models import Hospital

    linked = db.execute(select(DirectoryFacility.id).where(DirectoryFacility.linked_hospital_id.is_not(None)))
    claimed = db.execute(select(Hospital.claimed_directory_id).where(Hospital.claimed_directory_id.is_not(None)))
    return {r[0] for r in linked} | {r[0] for r in claimed}


def _retire_area_rows(db: Session, res: ImportResult) -> None:
    """Earlier imports stored osmium's area ids ("a…") as listings of their own, next to the same way ("w…")."""
    rows = db.execute(select(DirectoryFacility).where(DirectoryFacility.source == "OSM",
                                                      DirectoryFacility.source_ref.like("a%"))).scalars().all()
    rows = [r for r in rows if canonical_ref(r.source_ref) != r.source_ref and r.merged_into_id is None]
    if not rows:
        return
    by_ref = {d.source_ref: d for d in db.execute(select(DirectoryFacility).where(
        DirectoryFacility.source_ref.in_([canonical_ref(r.source_ref) for r in rows]))).scalars()}
    referenced = _referenced_ids(db)
    for area in rows:
        ref, old = canonical_ref(area.source_ref), area.source_ref
        element = by_ref.get(ref)
        if element is None:  # only the area was stored: rename it, keeping the listing id (and any claim)
            area.source_ref = ref
            by_ref[ref] = area
            db.flush()
            continue
        keep, drop = element, area
        if area.id in referenced and element.id not in referenced:  # the claimed/linked row keeps the element id
            element.source_ref = f"~{uuid.uuid4().hex[:20]}"
            db.flush()
            area.source_ref = ref
            db.flush()
            element.source_ref = old
            keep, drop = area, element
            by_ref[ref] = area
        drop.is_active, drop.merged_into_id = False, keep.id
        res.merged += 1
        db.flush()


def import_osm(db: Session, hospitals_path: str, districts_path: str,
               curated: Sequence[Curated] = ()) -> ImportResult:
    """Import OSM hospitals, merge duplicates, then apply ``curated`` corrections (the CLI passes CURATED)."""
    res = ImportResult()
    if load_district_polygons(db, districts_path) == 0:
        raise ValueError("No J&K district boundaries found in the districts file")
    validate_curated(curated)
    _retire_area_rows(db, res)
    records: list[_Record] = []
    for ref, item in _features(hospitals_path, res).items():
        f = item["feature"]
        tags = {k: v for k, v in f.get("properties", {}).items() if not k.startswith("@")}
        name = (tags.get("name:en") or tags.get("name") or "").strip()
        if not name:
            res.skipped_unnamed += 1
            continue
        if (SKIP.search(name) or str(tags.get("healthcare", "")) in ("veterinary",) or NOT_A_FACILITY.search(name)
                or any(tags.get(k) for k in NOT_OPEN_KEYS)):
            res.skipped_other += 1
            continue
        row = db.execute(text("""
            WITH g AS (SELECT ST_PointOnSurface(ST_SetSRID(ST_GeomFromGeoJSON(:geom), 4326)) AS pt)
            SELECT d.district_id, ST_Y(g.pt), ST_X(g.pt) FROM g JOIN _jk_districts d ON ST_Contains(d.geom, g.pt)
            LIMIT 1"""), {"geom": json.dumps(f["geometry"])}).first()
        if row is None:
            res.skipped_outside += 1  # outside J&K (bounding-box margin, Ladakh, across the LoC, Himachal, Punjab)
            continue
        records.append(_Record(ref, name, tags, row[0], row[1], row[2], ref[0] in "wr"))

    existing = {d.source_ref: d for d in db.execute(
        select(DirectoryFacility).where(DirectoryFacility.source == "OSM")).scalars()}
    seen: set[str] = set()
    for group in _clusters(records):
        rows = []
        for rec in group:
            values = _values(rec)
            if rec is group[0]:  # fill gaps from the other mappings of the same facility
                for k in ("address", "phone", "website", "emergency"):
                    if values[k] is None:
                        values[k] = next((v for v in (_values(o)[k] for o in group[1:]) if v is not None), None)
            point = func.ST_SetSRID(func.ST_MakePoint(rec.lon, rec.lat), 4326)
            d = existing.get(rec.ref)
            if d is None:
                d = DirectoryFacility(source="OSM", source_ref=rec.ref, location=point, **values)
                db.add(d)
                existing[rec.ref] = d
                res.imported += 1
            else:
                for k, v in values.items():
                    setattr(d, k, v)
                d.location, d.imported_at = point, func.now()
                res.updated += 1
            d.osm_refs, d.merged_into_id, d.curation, d.emergency_phone = [rec.ref], None, None, None
            seen.add(rec.ref)
            rows.append(d)
        db.flush()
        keeper = rows[0]
        keeper.osm_refs = [r.ref for r in group]
        for dup in rows[1:]:
            dup.is_active, dup.merged_into_id = False, keeper.id
            res.merged += 1
    db.flush()
    for d in existing.values():
        if d.is_active and d.source_ref not in seen:
            d.is_active = False
            res.deactivated += 1
    db.flush()
    apply_curation(db, curated, res, seen)  # with no entries this only retires curated-only listings
    res.linked = link_to_hospitals(db)
    audit.record(db, action="directory.imported", entity_type="directory", actor_type="SYSTEM",
                 meta={"source": "OSM", "curated_dataset": DATASET_VERSION if curated else None, **res.__dict__})
    db.commit()
    return res


def _values(rec: _Record) -> dict[str, Any]:
    t = rec.tags
    return dict(name=rec.name[:200], facility_type=facility_type(rec.name, t), ownership=_ownership(t),
                district_id=rec.district_id, address=_address(t), phone=_phone(t),
                website=(str(t.get("website") or t.get("contact:website") or "")[:300] or None),
                emergency={"yes": True, "no": False}.get(str(t.get("emergency", "")).lower()),
                tags={k: str(v)[:200] for k, v in list(t.items())[:40]}, is_active=True)


# ------------------------------------------------------------------ curated corrections
def validate_curated(entries: Iterable[Curated]) -> None:
    keys: set[str] = set()
    for c in entries:
        if c.key in keys or not re.fullmatch(r"[a-z0-9-]{3,48}", c.key) or (not c.osm and len(c.key) > 22):
            raise ValueError(f"curated key {c.key!r}: duplicated, not [a-z0-9-], or too long")
        keys.add(c.key)
        for name in (*Curated.FIELDS, "location", "hide"):
            fact = getattr(c, name)
            if fact is not None and not str(fact.source).startswith("https://"):
                raise ValueError(f"{c.key}.{name}: every curated value needs an https source URL")
        if c.facility_type and c.facility_type.value not in FACILITY_TYPES:
            raise ValueError(f"{c.key}: unknown facility type {c.facility_type.value}")
        if c.ownership and c.ownership.value not in OWNERSHIPS:
            raise ValueError(f"{c.key}: unknown ownership {c.ownership.value}")
        if c.website and not str(c.website.value).startswith(("https://", "http://")):
            raise ValueError(f"{c.key}: website must be a URL")
        if not c.osm and not (c.location and c.district and c.name):
            raise ValueError(f"{c.key}: a listing without OSM elements needs a verified name, location and district")
        if any(r[:1] not in ("n", "w", "r") or not r[1:].isdigit() for r in c.osm):
            raise ValueError(f"{c.key}: OSM elements are written n123 / w123 / r123")
        for f, _reason in c.clear:
            if f not in ("phone", "website", "address", "emergency", "ownership"):
                raise ValueError(f"{c.key}: cannot clear {f}")


def apply_curation(db: Session, entries: Sequence[Curated], res: ImportResult, present: set[str]) -> None:
    """Apply verified details. ``present``: OSM elements in this import (a curated entry never revives a listing
    whose element has been deleted from OpenStreetMap)."""
    rows = db.execute(select(DirectoryFacility)).scalars().all()
    by_ref = {d.source_ref: d for d in rows}
    by_id = {d.id: d for d in rows}
    districts = {d.code: d.id for d in db.execute(select(District)).scalars()}
    curated_refs: set[str] = set()
    for c in entries:
        if c.osm:
            found = [by_ref[r] for r in c.osm if r in present and r in by_ref]
            if not found:
                res.curated_missing.append(c.key)
                continue
            target = found[0]
            group = {d.id for d in found} | {d.merged_into_id for d in found if d.merged_into_id}
            for _ in range(2):  # rows already merged into any member belong to the same facility
                group |= {d.id for d in rows if d.merged_into_id in group}
            refs = list(target.osm_refs or [target.source_ref])
            for gid in sorted(group - {target.id}, key=str):
                g = by_id[gid]
                if g.is_active:
                    res.merged += 1
                g.is_active, g.merged_into_id = False, target.id
                for r in map(canonical_ref, g.osm_refs or [g.source_ref]):
                    if r not in refs and not r.startswith("c:"):
                        refs.append(r)
            target.osm_refs, target.merged_into_id, target.is_active = refs, None, True
        else:
            ref = f"c:{c.key}"
            curated_refs.add(ref)
            district_id = districts.get(c.district or "")
            if district_id is None:
                res.curated_missing.append(c.key)
                continue
            lat, lon = c.location.value
            point = func.ST_SetSRID(func.ST_MakePoint(lon, lat), 4326)
            target = by_ref.get(ref)
            if target is None:
                target = DirectoryFacility(source="CURATED", source_ref=ref, name=c.name.value, tags={},
                                           facility_type="HOSPITAL", district_id=district_id, location=point)
                db.add(target)
                res.curated_added += 1
            target.district_id, target.osm_refs, target.merged_into_id, target.is_active = district_id, [], None, True
            target.facility_type, target.imported_at = facility_type(c.name.value, {}), func.now()
        if c.location:
            lat, lon = c.location.value
            target.location = func.ST_SetSRID(func.ST_MakePoint(lon, lat), 4326)
        _apply_facts(target, c)
        if c.hide:
            target.is_active = False
            res.curated_hidden += 1
        else:
            res.curated += 1
    db.flush()
    for d in rows:  # curated-only listings removed from the dataset
        if d.source == "CURATED" and d.source_ref not in curated_refs and d.is_active:
            d.is_active = False
            res.deactivated += 1
    db.flush()


def _apply_facts(target: DirectoryFacility, c: Curated) -> None:
    fields: dict[str, dict[str, str]] = {}
    for name in (*Curated.FIELDS, "location"):
        fact = getattr(c, name)
        if fact is None:
            continue
        if name != "location":
            value = fact.value
            if name in ("phone", "emergency_phone"):
                value = str(value)[:40]
            setattr(target, name, value)
        fields[name] = {"source": fact.source, **({"note": fact.note} if fact.note else {})}
    cleared = {}
    for name, reason in c.clear:
        setattr(target, name, None)
        cleared[name] = reason
    target.curation = {
        "key": c.key, "dataset": DATASET_VERSION, "verified_on": c.verified_on, "fields": fields,
        **({"cleared": cleared} if cleared else {}),
        **({"hidden": {"reason": c.hide.value, "source": c.hide.source, "note": c.hide.note}} if c.hide else {}),
        **({"notes": c.notes} if c.notes else {}),
    }


# ------------------------------------------------------------------ reading
def link_to_hospitals(db: Session) -> int:
    """Listings sitting on an onboarded, real (non-synthetic) hospital are represented by that hospital."""
    r = db.execute(text("""
        UPDATE directory_facilities f SET linked_hospital_id = h.id
        FROM hospitals h
        WHERE h.is_synthetic = false AND h.is_active AND f.linked_hospital_id IS NULL
          AND ST_DWithin(f.location, h.location, :m)"""), {"m": LINK_RADIUS_M})
    return r.rowcount or 0


def verified(curation: dict[str, Any] | None) -> dict[str, Any] | None:
    """What was checked against official sources, for display next to the listing. None: OSM data only."""
    if not curation or curation.get("hidden"):
        return None
    fields = curation.get("fields") or {}
    if not fields and not curation.get("cleared"):
        return None
    sources: dict[str, list[str]] = {}
    for name, meta in fields.items():
        sources.setdefault(meta["source"], []).append(name)
    return {"fields": sorted(fields), "verified_on": curation.get("verified_on"), "dataset": curation.get("dataset"),
            "sources": [{"url": u, "fields": sorted(fs)} for u, fs in sources.items()],
            "removed": sorted(curation.get("cleared") or {})}


def _provenance(f: DirectoryFacility) -> dict[str, Any]:
    osm = f.source == "OSM"
    return {"source": "OpenStreetMap" if osm else "Official sources", "source_ref": f.source_ref,
            "attribution": ATTRIBUTION if osm else CURATED_ATTRIBUTION, "verified": verified(f.curation)}


def nearby(db: Session, lat: float, lon: float, radius_km: float, limit: int = 60) -> list[dict[str, Any]]:
    origin = func.ST_SetSRID(func.ST_MakePoint(lon, lat), 4326)
    dist = func.ST_Distance(DirectoryFacility.location, func.Geography(origin))
    rows = db.execute(select(DirectoryFacility, dist.label("m"), func.ST_Y(func.Geometry(DirectoryFacility.location)),
                             func.ST_X(func.Geometry(DirectoryFacility.location)), District.name)
                      .join(District, District.id == DirectoryFacility.district_id)
                      .where(DirectoryFacility.is_active.is_(True), DirectoryFacility.linked_hospital_id.is_(None),
                             func.ST_DWithin(DirectoryFacility.location, func.Geography(origin), radius_km * 1000))
                      .order_by(dist).limit(limit)).all()
    # Safety net: duplicates are merged on import, but never show the same name twice at one place.
    kept: list = []
    for row in rows:
        f, m, la, lo, _ = row
        key = name_key(f.name)
        if any(name_key(k[0].name) == key and abs(k[2] - la) < 0.005 and abs(k[3] - lo) < 0.006 for k in kept):
            continue
        kept.append(row)
    return [{"id": f.id, "name": f.name, "facility_type": f.facility_type, "ownership": f.ownership,
             "district": dname, "address": f.address, "phone": f.phone, "emergency_phone": f.emergency_phone,
             "website": f.website, "emergency": f.emergency, "location": {"lat": round(la, 6), "lon": round(lo, 6)},
             "distance_km": round(m / 1000, 1), **_provenance(f)} for f, m, la, lo, dname in kept]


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
            "emergency_phone": f.emergency_phone, "website": f.website,
            "location": {"lat": round(lat, 6), "lon": round(lon, 6)}, "osm_refs": f.osm_refs or [], **_provenance(f),
            "claim_status": "LINKED" if f.linked_hospital_id else ("PENDING" if pending else "CLAIMABLE")}


def stats(db: Session) -> dict[str, Any]:
    active = DirectoryFacility.is_active.is_(True)
    total = db.execute(select(func.count()).select_from(DirectoryFacility).where(active)).scalar_one()
    linked = db.execute(select(func.count()).select_from(DirectoryFacility)
                        .where(active, DirectoryFacility.linked_hospital_id.is_not(None))).scalar_one()
    checked = db.execute(select(func.count()).select_from(DirectoryFacility)
                         .where(active, DirectoryFacility.curation.is_not(None))).scalar_one()
    last = db.execute(select(func.max(DirectoryFacility.imported_at))).scalar_one()
    return {"listed": total, "linked_to_platform": linked, "verified_from_official_sources": checked,
            "curated_dataset": DATASET_VERSION, "last_import": last, "attribution": ATTRIBUTION}
