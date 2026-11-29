from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Header, Query, Response
from pydantic import BaseModel, Field

from ..core.deps import DB, CurrentPrincipal
from ..core.errors import NotFound
from ..core.rbac import Perm
from ..core.tenancy import authorize_hospital
from ..hospitals.service import get_hospital
from . import service

router = APIRouter(tags=["resources"])


class ResourceCounts(BaseModel):
    total_capacity: int = Field(ge=0, le=100_000)
    occupied: int = Field(ge=0, le=100_000)
    reserved: int = Field(0, ge=0, le=100_000)
    out_of_service: int = Field(0, ge=0, le=100_000)
    notes: str | None = Field(None, max_length=500)
    expected_version: int | None = Field(None, ge=1, description="Optimistic concurrency (or send If-Match)")


class FreshnessIn(BaseModel):
    max_age_minutes: int | None = Field(None, ge=1, le=10080, description="null resets to the type default")


def _if_match(value: str | None) -> int | None:
    if not value:
        return None
    try:
        return int(value.strip().strip('"').removeprefix("W/").strip('"'))
    except ValueError:
        return None


@router.get("/hospitals/{hospital_id}/resources", summary="Current inventory with derived status & freshness")
def get_resources(hospital_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    authorize_hospital(db, principal, hospital_id, Perm.HOSPITAL_VIEW)
    return {"hospital_id": hospital_id, "items": service.inventory_view(db, hospital_id)}


@router.get("/hospitals/{hospital_id}/availability", summary="Public, source-labelled availability (verified only)")
def public_availability(hospital_id: uuid.UUID, db: DB):
    h = get_hospital(db, hospital_id)
    if h.verification_status != "VERIFIED":
        raise NotFound("Hospital not found")
    from ..hospitals import publication

    items = service.inventory_view(db, hospital_id)
    public_keys = ("resource_code", "name", "category", "total_capacity", "operational_capacity", "available",
                   "status", "reported_at", "source", "age_minutes", "freshness_threshold_minutes")
    pub = publication.effective(h.publication)
    return {"hospital_id": hospital_id,
            "disclaimer": "Reported by the hospital. Availability is not a booking; confirm with the hospital.",
            "counts_published": pub.availability_detail == "counts",
            "items": publication.filter_resources([{k: i[k] for k in public_keys} for i in items], pub)}


@router.put("/hospitals/{hospital_id}/resources/{resource_code}", summary="Report counts for one resource (portal)")
def put_resource(hospital_id: uuid.UUID, resource_code: str, body: ResourceCounts, principal: CurrentPrincipal,
                 db: DB, response: Response, if_match: str | None = Header(None)):
    h = authorize_hospital(db, principal, hospital_id, Perm.RESOURCES_UPDATE)
    update = service.CanonicalUpdate(resource_code=resource_code.upper(), total_capacity=body.total_capacity,
                                     occupied=body.occupied, reserved=body.reserved,
                                     out_of_service=body.out_of_service, notes=body.notes,
                                     expected_version=body.expected_version or _if_match(if_match))
    result = service.apply_update(db, principal, h, update, source="PORTAL")
    th = service.thresholds(db, [h.id])[(h.id, result.inventory.resource_code)]
    response.headers["ETag"] = f'"{result.inventory.version}"'
    return {"result": result.status, "event_id": result.event_id,
            "resource": service.serialise(result.inventory, None, th)}


@router.delete("/hospitals/{hospital_id}/resources/{resource_code}", status_code=204,
               summary="Stop tracking a resource type")
def delete_resource(hospital_id: uuid.UUID, resource_code: str, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.RESOURCES_CONFIGURE)
    service.remove_resource(db, principal, h, resource_code.upper())
    return Response(status_code=204)


@router.put("/hospitals/{hospital_id}/freshness/{resource_code}", summary="Override the freshness threshold")
def put_freshness(hospital_id: uuid.UUID, resource_code: str, body: FreshnessIn, principal: CurrentPrincipal,
                  db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.RESOURCES_CONFIGURE)
    service.set_freshness(db, principal, h, resource_code.upper(), body.max_age_minutes)
    return {"resource_code": resource_code.upper(),
            "max_age_minutes": service.thresholds(db, [h.id])[(h.id, resource_code.upper())]}


class EventOut(BaseModel):
    id: uuid.UUID
    resource_code: str
    source: str
    source_ref: str | None
    external_event_id: str | None
    status: str
    error_code: str | None
    error_message: str | None
    payload: dict
    previous: dict | None
    resulting_version: int | None
    source_timestamp: datetime | None
    received_at: datetime


@router.get("/hospitals/{hospital_id}/resource-events", summary="Update history (applied, duplicate, rejected)")
def resource_events(hospital_id: uuid.UUID, principal: CurrentPrincipal, db: DB,
                    resource_code: str | None = None,
                    status: Literal["APPLIED", "DUPLICATE", "REJECTED", "OUTDATED"] | None = None,
                    limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)):
    authorize_hospital(db, principal, hospital_id, Perm.HOSPITAL_VIEW)
    rows, total = service.events_page(db, hospital_id, resource_code=resource_code, status=status, limit=limit,
                                      offset=offset)
    return {"items": [EventOut.model_validate(r, from_attributes=True) for r in rows], "total": total,
            "limit": limit, "offset": offset}
