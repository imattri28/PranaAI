from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, Header, Response, UploadFile
from fastapi.responses import JSONResponse, PlainTextResponse
from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy import select

from ..core import ratelimit
from ..core.config import get_settings
from ..core.deps import DB, CurrentPrincipal, IntegrationPrincipal, require, require_scope
from ..core.errors import NotFound, ValidationFailed
from ..core.rbac import Perm, Principal
from ..core.tenancy import authorize_hospital
from ..hospitals import schemas as hschemas
from ..hospitals import service as hospitals
from ..resources import service as resources
from . import service
from .models import ImportBatch, IntegrationClient

router = APIRouter(tags=["integrations"])


# ------------------------------------------------------------------ management (hospital admins)
class ClientIn(BaseModel):
    name: str = Field(min_length=3, max_length=120)
    kind: Literal["REST_API", "HMIS_AGENT"] = "REST_API"
    vendor: str | None = Field(None, max_length=120)
    scopes: list[str] = Field(default_factory=lambda: ["resources:write"], min_length=1)
    expected_interval_minutes: int = Field(15, ge=1, le=1440)
    expires_in_days: int | None = Field(365, ge=1, le=730)


@router.get("/hospitals/{hospital_id}/integrations", summary="API clients with sync health")
def list_clients(hospital_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    authorize_hospital(db, principal, hospital_id, Perm.INTEGRATIONS_MANAGE)
    clients = db.execute(select(IntegrationClient).where(IntegrationClient.hospital_id == hospital_id)
                         .order_by(IntegrationClient.created_at.desc())).scalars().all()
    return {"items": service.health(db, list(clients))}


@router.post("/hospitals/{hospital_id}/integrations", status_code=201,
             summary="Create an API key (shown once; only its hash is stored)")
def create_client(hospital_id: uuid.UUID, body: ClientIn, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.INTEGRATIONS_MANAGE)
    client, key = service.create_client(db, principal, h, name=body.name, kind=body.kind, vendor=body.vendor,
                                        scopes=body.scopes, expected_interval_minutes=body.expected_interval_minutes,
                                        expires_in_days=body.expires_in_days)
    return {"id": client.id, "api_key": key, "key_prefix": client.key_prefix, "scopes": client.scopes,
            "expires_at": client.expires_at,
            "warning": "Store this key securely now. It cannot be shown again."}


@router.post("/hospitals/{hospital_id}/integrations/{client_id}/rotate", summary="Issue a new key, invalidate old")
def rotate(hospital_id: uuid.UUID, client_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.INTEGRATIONS_MANAGE)
    client, key = service.rotate_client(db, principal, h, client_id)
    return {"id": client.id, "api_key": key, "key_prefix": client.key_prefix}


@router.post("/hospitals/{hospital_id}/integrations/{client_id}/revoke", status_code=204)
def revoke(hospital_id: uuid.UUID, client_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.INTEGRATIONS_MANAGE)
    service.revoke_client(db, principal, h, client_id)
    return Response(status_code=204)


@router.get("/admin/integrations", summary="Platform-wide integration health")
def admin_health(db: DB, principal: Annotated[Principal, Depends(require(Perm.PLATFORM_INTEGRATIONS_VIEW))]):
    clients = db.execute(select(IntegrationClient).order_by(IntegrationClient.last_success_at.asc().nullsfirst())
                         ).scalars().all()
    return {"items": service.health(db, list(clients))}


# ------------------------------------------------------------------ machine API (API key)
class CanonicalResourceEvent(BaseModel):
    """Canonical resource update. ``available`` is optional and, if sent, must equal the derived value."""

    event_id: str = Field(min_length=1, max_length=128, description="Unique per source; used for deduplication")
    hospital_id: uuid.UUID | None = Field(None, description="Optional; must match the key's hospital")
    resource_type: str = Field(min_length=2, max_length=32, pattern=r"^[A-Z0-9_]+$")
    total_capacity: int = Field(ge=0, le=100_000)
    occupied: int = Field(ge=0, le=100_000)
    reserved: int = Field(0, ge=0, le=100_000)
    out_of_service: int = Field(0, ge=0, le=100_000)
    available: int | None = Field(None, ge=0)
    source: Literal["HOSPITAL_HMIS", "HOSPITAL_API", "INTEGRATION_AGENT"] = "HOSPITAL_API"
    updated_at: AwareDatetime
    notes: str | None = Field(None, max_length=500)


class ResourceBatch(BaseModel):
    events: list[CanonicalResourceEvent] = Field(min_length=1, max_length=500)


class ServiceStatusIn(BaseModel):
    service_code: str = Field(pattern=r"^[A-Z0-9_]+$", max_length=32)
    status: Literal["AVAILABLE", "LIMITED", "UNAVAILABLE"]
    is_24x7: bool = False
    notes: str | None = Field(None, max_length=500)


@router.get("/integrations/me", summary="Validate an API key and show its scope")
def integration_me(principal: IntegrationPrincipal, db: DB):
    db.commit()  # persist last_used_at
    return {"client_id": principal.integration_client_id, "hospital_id": principal.integration_hospital_id,
            "name": principal.display_name, "scopes": sorted(principal.integration_scopes)}


@router.post("/integrations/resource-events", summary="Submit canonical resource updates (batch, idempotent)")
def ingest(body: ResourceBatch, principal: IntegrationPrincipal, db: DB,
           idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None):
    require_scope(principal, "resources:write")
    ratelimit.hit(f"ingest:{principal.integration_client_id}", *get_settings().rl_ingest)
    scope = f"integration:{principal.integration_client_id}"
    digest = service.request_hash(body.model_dump(mode="json"))
    prior = service.idempotent_replay(db, scope, idempotency_key, digest)
    if prior is not None:
        return JSONResponse(prior.response, status_code=prior.status_code, headers={"Idempotent-Replayed": "true"})
    hid = principal.integration_hospital_id
    for e in body.events:
        if e.hospital_id is not None and e.hospital_id != hid:
            raise ValidationFailed("Event hospital_id does not match this key's hospital", code="HOSPITAL_MISMATCH",
                                   details={"event_id": e.event_id})
    h = hospitals.get_hospital(db, hid)
    source = "HMIS_AGENT" if any(e.source == "INTEGRATION_AGENT" for e in body.events) else "API"
    results = service.ingest_resource_events(db, principal, h, [e.model_dump() for e in body.events], source)
    summary = {s: sum(1 for r in results if r["result"] == s) for s in ("APPLIED", "DUPLICATE", "OUTDATED",
                                                                       "REJECTED")}
    response = {"hospital_id": str(hid), "summary": summary, "results": results,
                "note": "Accepted updates are reported availability, not clinical confirmation."}
    status = 200 if summary["REJECTED"] < len(results) else 422
    service.store_idempotent(db, scope, idempotency_key, digest, status, response)
    return JSONResponse(response, status_code=status)


@router.put("/integrations/services", summary="Update service capability statuses")
def ingest_services(body: list[ServiceStatusIn], principal: IntegrationPrincipal, db: DB):
    require_scope(principal, "services:write")
    if not 1 <= len(body) <= 100:
        raise ValidationFailed("Send between 1 and 100 services", code="BATCH_SIZE")
    h = hospitals.get_hospital(db, principal.integration_hospital_id)
    out = []
    for s in body:
        hs = hospitals.set_service(db, principal, h, s.service_code,
                                   hschemas.ServiceUpdate(status=s.status, is_24x7=s.is_24x7, notes=s.notes),
                                   source="API")
        out.append({"service_code": hs.service_code, "status": hs.status})
    return {"items": out}


@router.get("/integrations/resources", summary="Read back current state for this key's hospital")
def integration_read(principal: IntegrationPrincipal, db: DB):
    require_scope(principal, "resources:read")
    return {"items": resources.inventory_view(db, principal.integration_hospital_id)}


# ------------------------------------------------------------------ CSV imports (portal)
def _batch_out(b: ImportBatch, include_rows: bool = True) -> dict:
    return {"id": b.id, "kind": b.kind, "filename": b.filename, "status": b.status, "row_count": b.row_count,
            "error_count": b.error_count, "errors": b.errors[:200], "rows": b.rows[:200] if include_rows else None,
            "result": b.result, "created_at": b.created_at, "committed_at": b.committed_at}


@router.get("/imports/templates/{kind}", response_class=PlainTextResponse, summary="Download a CSV template")
def template(kind: Literal["RESOURCES", "SERVICES", "DOCTORS", "SCHEDULES"]):
    return PlainTextResponse(service.CSV_TEMPLATES[kind], media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="prana-{kind.lower()}.csv"'})


@router.post("/hospitals/{hospital_id}/imports", status_code=201, summary="Upload CSV → validated preview")
async def upload(hospital_id: uuid.UUID, principal: CurrentPrincipal, db: DB,
                 kind: Annotated[Literal["RESOURCES", "SERVICES", "DOCTORS", "SCHEDULES"], Form()],
                 file: Annotated[UploadFile, File()]):
    h = authorize_hospital(db, principal, hospital_id, Perm.IMPORTS_RUN)
    name = file.filename or "upload.csv"
    if not name.lower().endswith(".csv"):
        raise ValidationFailed("Upload a .csv file", code="FILE_NOT_CSV")
    content = await file.read(get_settings().csv_max_bytes + 1)
    return _batch_out(service.preview_csv(db, principal, h, kind, name, content))


@router.get("/hospitals/{hospital_id}/imports")
def list_imports(hospital_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    authorize_hospital(db, principal, hospital_id, Perm.IMPORTS_RUN)
    rows = db.execute(select(ImportBatch).where(ImportBatch.hospital_id == hospital_id)
                      .order_by(ImportBatch.created_at.desc()).limit(50)).scalars()
    return {"items": [_batch_out(b, include_rows=False) for b in rows]}


@router.get("/hospitals/{hospital_id}/imports/{batch_id}")
def get_import(hospital_id: uuid.UUID, batch_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    authorize_hospital(db, principal, hospital_id, Perm.IMPORTS_RUN)
    b = db.get(ImportBatch, batch_id)
    if b is None or b.hospital_id != hospital_id:
        raise NotFound("Import not found")
    return _batch_out(b)


class CommitIn(BaseModel):
    skip_invalid: bool = False


@router.post("/hospitals/{hospital_id}/imports/{batch_id}/commit", summary="Apply a previewed import atomically")
def commit(hospital_id: uuid.UUID, batch_id: uuid.UUID, body: CommitIn, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.IMPORTS_RUN)
    return _batch_out(service.commit_import(db, principal, h, batch_id, skip_invalid=body.skip_invalid),
                      include_rows=False)


@router.post("/hospitals/{hospital_id}/imports/{batch_id}/discard")
def discard(hospital_id: uuid.UUID, batch_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.IMPORTS_RUN)
    return _batch_out(service.discard_import(db, principal, h, batch_id), include_rows=False)
