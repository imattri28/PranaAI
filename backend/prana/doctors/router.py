from __future__ import annotations

import uuid
from datetime import timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import AwareDatetime, BaseModel, EmailStr, Field

from ..core.deps import DB, CurrentPrincipal, OptionalPrincipal, require
from ..core.errors import NotFound, ValidationFailed
from ..core.rbac import Perm, Principal
from ..core.security import utcnow
from ..core.tenancy import authorize_hospital
from ..hospitals.service import get_hospital
from . import service

router = APIRouter(tags=["doctors"])


class DoctorIn(BaseModel):
    full_name: str = Field(min_length=3, max_length=160)
    registration_number: str = Field(min_length=3, max_length=64, pattern=r"^[A-Za-z0-9/\-. ]+$")
    registration_council: str | None = Field(None, max_length=80)
    specialty_code: str = Field(max_length=32)
    qualification: str | None = Field(None, max_length=200)
    phone: str | None = Field(None, max_length=20)
    email: EmailStr | None = None
    department_id: uuid.UUID | None = None
    designation: str | None = Field(None, max_length=120)


class DoctorPatch(BaseModel):
    full_name: str | None = Field(None, min_length=3, max_length=160)
    specialty_code: str | None = Field(None, max_length=32)
    qualification: str | None = Field(None, max_length=200)
    phone: str | None = Field(None, max_length=20)
    email: EmailStr | None = None
    department_id: uuid.UUID | None = None
    designation: str | None = Field(None, max_length=120)


class ShiftIn(BaseModel):
    doctor_id: uuid.UUID
    kind: Literal["ON_DUTY", "ON_CALL", "EMERGENCY_COVER", "LEAVE", "UNAVAILABLE"]
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    department_id: uuid.UUID | None = None
    notes: str | None = Field(None, max_length=500)


class CancelIn(BaseModel):
    reason: str | None = Field(None, max_length=500)


class DoctorVerification(BaseModel):
    status: Literal["VERIFIED", "REJECTED", "PENDING"]
    notes: str | None = Field(None, max_length=1000)


def _shift_out(s) -> dict:
    return {"id": s.id, "doctor_id": s.doctor_id, "department_id": s.department_id, "kind": s.kind,
            "starts_at": s.starts_at, "ends_at": s.ends_at, "status": s.status, "source": s.source,
            "confirmed_at": s.confirmed_at, "confirmed_by": s.confirmed_by, "notes": s.notes}


@router.get("/hospitals/{hospital_id}/doctors", summary="Doctor roster (public view for verified hospitals)")
def list_doctors(hospital_id: uuid.UUID, db: DB, principal: OptionalPrincipal):
    staff_view = principal is not None and principal.can_on_hospital(Perm.HOSPITAL_VIEW, hospital_id)
    items = service.roster(db, hospital_id, include_contact=staff_view)
    if not staff_view:
        from ..hospitals import publication

        h = get_hospital(db, hospital_id)
        if h.verification_status != "VERIFIED":
            raise NotFound("Hospital not found")
        pub = publication.effective(h.publication)
        items = publication.filter_roster(items, pub)
        if pub.roster == "hidden":
            return {"items": [], "roster_published": False,
                    "note": "This hospital does not publish its doctor roster. Call the hospital to ask."}
    return {"items": items,
            "note": "‘Scheduled’ duty is the published roster; ‘confirmed’ means hospital staff confirmed it."}


@router.post("/hospitals/{hospital_id}/doctors", status_code=201, summary="Add or link a doctor")
def add_doctor(hospital_id: uuid.UUID, body: DoctorIn, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.DOCTORS_MANAGE)
    doc, created = service.add_doctor(db, principal, h, body.model_dump() | {"email": body.email and str(body.email)})
    return {"id": doc.id, "created": created, "verification_status": doc.verification_status}


@router.patch("/hospitals/{hospital_id}/doctors/{doctor_id}")
def patch_doctor(hospital_id: uuid.UUID, doctor_id: uuid.UUID, body: DoctorPatch, principal: CurrentPrincipal,
                 db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.DOCTORS_MANAGE)
    data = body.model_dump(exclude_unset=True)
    if "email" in data and data["email"]:
        data["email"] = str(data["email"])
    doc = service.update_doctor(db, principal, h, doctor_id, data)
    return {"id": doc.id, "verification_status": doc.verification_status}


@router.delete("/hospitals/{hospital_id}/doctors/{doctor_id}", status_code=204,
               summary="Remove a doctor from this hospital (future shifts are cancelled)")
def delete_doctor(hospital_id: uuid.UUID, doctor_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.DOCTORS_MANAGE)
    service.remove_doctor(db, principal, h, doctor_id)


@router.get("/hospitals/{hospital_id}/shifts", summary="Duty shifts in a time window (max 31 days)")
def get_shifts(hospital_id: uuid.UUID, principal: CurrentPrincipal, db: DB,
               start: AwareDatetime | None = None, end: AwareDatetime | None = None):
    authorize_hospital(db, principal, hospital_id, Perm.HOSPITAL_VIEW)
    start = start or utcnow() - timedelta(days=1)
    end = end or start + timedelta(days=8)
    if end <= start or end - start > timedelta(days=31):
        raise ValidationFailed("Window must be positive and at most 31 days", code="WINDOW_INVALID")
    return {"items": [_shift_out(s) for s in service.list_shifts(db, hospital_id, start, end)]}


@router.post("/hospitals/{hospital_id}/shifts", status_code=201)
def post_shift(hospital_id: uuid.UUID, body: ShiftIn, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.SCHEDULES_MANAGE)
    return _shift_out(service.create_shift(db, principal, h, body.model_dump()))


@router.post("/hospitals/{hospital_id}/shifts/{shift_id}/confirm", summary="Confirm the shift is actually staffed")
def confirm(hospital_id: uuid.UUID, shift_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.SCHEDULES_CONFIRM)
    return _shift_out(service.confirm_shift(db, principal, h, shift_id))


@router.post("/hospitals/{hospital_id}/shifts/{shift_id}/cancel")
def cancel(hospital_id: uuid.UUID, shift_id: uuid.UUID, body: CancelIn, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.SCHEDULES_MANAGE)
    return _shift_out(service.cancel_shift(db, principal, h, shift_id, body.reason))


@router.post("/admin/doctors/{doctor_id}/verification", summary="Record registration verification (platform ops)")
def verify(doctor_id: uuid.UUID, body: DoctorVerification, db: DB,
           principal: Annotated[Principal, Depends(require(Perm.PLATFORM_HOSPITALS_VERIFY))]):
    doc = service.verify_doctor(db, principal, doctor_id, body.status, body.notes)
    return {"id": doc.id, "verification_status": doc.verification_status}

