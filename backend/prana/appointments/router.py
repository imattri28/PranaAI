from __future__ import annotations

import uuid
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from ..core import ratelimit
from ..core.deps import DB, CurrentPrincipal, require
from ..core.rbac import Perm, Principal
from ..core.tenancy import authorize_hospital
from . import service

router = APIRouter(tags=["appointments & family"])
Patient = Annotated[Principal, Depends(require(Perm.PATIENT_SELF))]


class AppointmentIn(BaseModel):
    hospital_id: uuid.UUID
    department_id: uuid.UUID | None = None
    visit_date: date
    session: Literal["MORNING", "AFTERNOON"]
    reason: str | None = Field(None, max_length=500)
    contact_phone: str | None = Field(None, max_length=16)
    share_consent: bool = False
    client_request_id: str | None = Field(None, max_length=64, pattern=r"^[A-Za-z0-9_-]{8,64}$")


class RespondIn(BaseModel):
    decision: Literal["CONFIRMED", "DECLINED"]
    time: str | None = Field(None, pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
    note: str | None = Field(None, max_length=500)


class StatusIn(BaseModel):
    status: Literal["CHECKED_IN", "COMPLETED", "NO_SHOW"]


class FamilyIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    phone: str = Field(min_length=10, max_length=16)
    relation: str | None = Field(None, max_length=40)


# ------------------------------------------------------------------ patient
@router.post("/appointments", status_code=201, summary="Ask a hospital for an OPD visit (confirmed by the hospital)")
def create(body: AppointmentIn, principal: Patient, db: DB):
    from ..identity.service import normalise_phone

    ratelimit.hit(f"appointment:user:{principal.user_id}", 10, 3600)
    data = body.model_dump()
    if body.contact_phone:
        data["contact_phone"] = normalise_phone(body.contact_phone)
    return service.serialise(db, service.request(db, principal, data), for_hospital=False)


@router.get("/appointments/mine")
def mine(principal: Patient, db: DB):
    return {"items": [service.serialise(db, a, for_hospital=False) for a in service.mine(db, principal)]}


@router.post("/appointments/{appointment_id}/cancel")
def cancel(appointment_id: uuid.UUID, principal: Patient, db: DB):
    return service.serialise(db, service.cancel(db, principal, appointment_id), for_hospital=False)


@router.get("/patients/me/family", summary="Family contacts told about urgent requests (when the patient asks)")
def family(principal: Patient, db: DB):
    return {"items": [{"id": c.id, "name": c.name, "phone": c.phone, "relation": c.relation}
                      for c in service.family(db, principal)], "max": service.MAX_FAMILY_CONTACTS}


@router.post("/patients/me/family", status_code=201)
def add_family(body: FamilyIn, principal: Patient, db: DB):
    c = service.add_family(db, principal, name=body.name, phone=body.phone, relation=body.relation)
    return {"id": c.id, "name": c.name, "phone": c.phone, "relation": c.relation}


@router.delete("/patients/me/family/{contact_id}", status_code=204)
def remove_family(contact_id: uuid.UUID, principal: Patient, db: DB):
    service.remove_family(db, principal, contact_id)


# ------------------------------------------------------------------ hospital
@router.get("/hospitals/{hospital_id}/appointments", summary="OPD visit requests and the day list")
def for_hospital(hospital_id: uuid.UUID, principal: CurrentPrincipal, db: DB, day: date | None = Query(None),
                 status: Literal["REQUESTED", "CONFIRMED", "DECLINED", "CANCELLED", "CHECKED_IN", "COMPLETED",
                                 "NO_SHOW"] | None = None):
    h = authorize_hospital(db, principal, hospital_id, Perm.APPOINTMENTS_MANAGE)
    return {"items": [service.serialise(db, a, for_hospital=True) for a in service.for_hospital(db, h, day, status)]}


@router.post("/hospitals/{hospital_id}/appointments/{appointment_id}/respond", summary="Confirm (token) or decline")
def respond(hospital_id: uuid.UUID, appointment_id: uuid.UUID, body: RespondIn, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.APPOINTMENTS_MANAGE)
    a = service.respond(db, principal, h, appointment_id, decision=body.decision, time=body.time, note=body.note)
    return service.serialise(db, a, for_hospital=True)


@router.post("/hospitals/{hospital_id}/appointments/{appointment_id}/status", summary="Check in, complete, no-show")
def set_status(hospital_id: uuid.UUID, appointment_id: uuid.UUID, body: StatusIn, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.APPOINTMENTS_MANAGE)
    return service.serialise(db, service.set_status(db, principal, h, appointment_id, body.status), for_hospital=True)
