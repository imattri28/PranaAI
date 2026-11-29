from __future__ import annotations

import uuid

from fastapi import APIRouter, Query
from fastapi.responses import PlainTextResponse

from ..core.deps import DB, CurrentPrincipal
from . import service

router = APIRouter(tags=["analytics"])


@router.get("/analytics/states/{state_code}/overview", summary="State command-centre overview (aggregated)")
def state_overview(state_code: str, principal: CurrentPrincipal, db: DB):
    return service.state_overview(db, principal, state_code.upper())


@router.get("/analytics/states/{state_code}/report.csv", response_class=PlainTextResponse,
            summary="District comparison report (CSV)")
def state_report(state_code: str, principal: CurrentPrincipal, db: DB):
    csv_text = service.export_csv(service.state_overview(db, principal, state_code.upper()))
    return PlainTextResponse(csv_text, media_type="text/csv", headers={
        "Content-Disposition": f'attachment; filename="prana-{state_code.lower()}-districts.csv"'})


@router.get("/analytics/districts/{district_id}/overview", summary="District overview with hospital drill-down")
def district_overview(district_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    return service.district_overview(db, principal, district_id)


@router.get("/analytics/shortages", summary="Critical resource shortages (and 'no data' listed separately)")
def shortages(principal: CurrentPrincipal, db: DB, state_code: str = "JK"):
    return service.shortages(db, principal, state_code.upper())


@router.get("/analytics/trends", summary="Hourly capacity trend for a resource")
def trends(principal: CurrentPrincipal, db: DB, resource_code: str = "ICU_BED", state_code: str = "JK",
           district_id: uuid.UUID | None = None, hospital_id: uuid.UUID | None = None,
           hours: int = Query(48, ge=1, le=24 * 31)):
    return service.trends(db, principal, state_code=state_code.upper(), district_id=district_id,
                          hospital_id=hospital_id, resource_code=resource_code.upper(), hours=hours)


@router.get("/hospitals/{hospital_id}/analytics", summary="Hospital operational analytics")
def hospital_analytics(hospital_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    return service.hospital_analytics(db, principal, hospital_id)
