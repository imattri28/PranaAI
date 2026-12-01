"""Public overview for the home page: the connected network, OpenStreetMap listings and the latest reports.

Read-only and patient-free. Only VERIFIED, active hospitals appear. Publication controls apply as on every other
public path (hospitals/publication.py): a hospital that publishes "status only" contributes its status and
freshness but never its counts, and is left out of the ICU total; equipment is left out when a hospital hides it.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from geoalchemy2 import Geometry
from sqlalchemy import cast, func, select
from sqlalchemy.orm import Session

from ..core.security import utcnow
from ..directory.models import DirectoryFacility
from ..directory.service import ATTRIBUTION
from ..geo.models import District
from ..hospitals import publication
from ..hospitals.models import Hospital
from ..resources import service as resources
from ..resources.models import ResourceInventory, ResourceType

LATEST_UPDATES = 8
HEADLINE_RESOURCE = "ICU_BED"
NOT_CURRENT = ("STALE", "UNKNOWN")
UPDATE_KEYS = ("resource_code", "name", "category", "available", "status", "reported_at", "source", "age_minutes",
               "freshness_threshold_minutes")
DISCLAIMER = "Reported by hospitals. Availability is not a booking; confirm with the hospital before travelling."


def _observed(inv: ResourceInventory) -> datetime | None:
    return inv.reported_at or inv.received_at


def overview(db: Session) -> dict[str, Any]:
    now = utcnow()
    geom = cast(Hospital.location, Geometry)
    rows = db.execute(select(Hospital, func.ST_Y(geom), func.ST_X(geom), District)
                      .join(District, District.id == Hospital.district_id)
                      .where(Hospital.is_active.is_(True), Hospital.verification_status == "VERIFIED")
                      .order_by(Hospital.name)).all()
    ids = [h.id for h, *_ in rows]
    pubs = {h.id: publication.effective(h.publication) for h, *_ in rows}
    names = {h.id: (h.name, d.name) for h, _, _, d in rows}

    inventory: list[ResourceInventory] = []
    if ids:
        inventory = list(db.execute(select(ResourceInventory).where(
            ResourceInventory.hospital_id.in_(ids), ResourceInventory.received_at.is_not(None))).scalars())
    th = resources.thresholds(db, ids)
    rtypes = {r.code: r for r in db.execute(select(ResourceType)).scalars()}

    last_updated: dict[uuid.UUID, datetime] = {}
    icu = {"available": 0, "hospitals_reporting": 0, "hospitals_status_only": 0, "hospitals_not_current": 0,
           "latest_report_at": None}
    for inv in inventory:
        seen = _observed(inv)
        if seen and (inv.hospital_id not in last_updated or seen > last_updated[inv.hospital_id]):
            last_updated[inv.hospital_id] = seen
        if inv.resource_code != HEADLINE_RESOURCE:
            continue
        status = resources.availability_status(inv, th[(inv.hospital_id, inv.resource_code)], now)
        if status in NOT_CURRENT:
            icu["hospitals_not_current"] += 1
        elif pubs[inv.hospital_id].availability_detail == "status_only":
            icu["hospitals_status_only"] += 1
        else:
            icu["hospitals_reporting"] += 1
            icu["available"] += inv.available
            if seen and (icu["latest_report_at"] is None or seen > icu["latest_report_at"]):
                icu["latest_report_at"] = seen
    if icu["hospitals_reporting"] == 0:
        icu["available"] = None  # "no current reports" is not the same as "none free"

    updates: list[dict[str, Any]] = []
    for inv in sorted(inventory, key=lambda i: _observed(i) or now, reverse=True):
        item = resources.serialise(inv, rtypes.get(inv.resource_code), th[(inv.hospital_id, inv.resource_code)], now)
        item["reported_at"] = item["reported_at"] or item["received_at"]
        shown = publication.filter_resources([{k: item[k] for k in UPDATE_KEYS}], pubs[inv.hospital_id])
        if not shown:
            continue  # equipment hidden by this hospital
        name, district = names[inv.hospital_id]
        updates.append({"hospital": {"id": inv.hospital_id, "name": name, "district": district},
                        "counts_hidden": False, **shown[0]})
        if len(updates) == LATEST_UPDATES:
            break

    listings = db.execute(select(func.ST_Y(func.Geometry(DirectoryFacility.location)),
                                 func.ST_X(func.Geometry(DirectoryFacility.location)))
                          .where(DirectoryFacility.is_active.is_(True),
                                 DirectoryFacility.linked_hospital_id.is_(None))).all()
    osm_listed = db.execute(select(func.count()).select_from(DirectoryFacility)
                            .where(DirectoryFacility.is_active.is_(True))).scalar_one()
    districts_total = db.execute(select(func.count()).select_from(District)).scalar_one()

    return {
        "generated_at": now,
        "counts": {"connected_hospitals": len(rows), "districts_covered": len({d.id for *_, d in rows}),
                   "districts_total": districts_total, "osm_listed": osm_listed},
        "icu_beds": icu,
        "hospitals": [{"id": h.id, "name": h.name, "hospital_type": h.hospital_type, "district": d.name,
                       "district_code": d.code, "lat": round(lat, 5), "lon": round(lon, 5),
                       "last_updated": last_updated.get(h.id), "is_synthetic": h.is_synthetic}
                      for h, lat, lon, d in rows],
        "listings": [[round(lat, 4), round(lon, 4)] for lat, lon in listings],
        "updates": updates,
        "attribution": ATTRIBUTION,
        "disclaimer": DISCLAIMER,
    }
