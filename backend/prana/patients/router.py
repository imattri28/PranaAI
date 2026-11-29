from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from ..core.deps import DB, require
from ..core.rbac import Perm, Principal
from . import service

router = APIRouter(tags=["patients"])
Patient = Annotated[Principal, Depends(require(Perm.PATIENT_SELF))]


class ProfileOut(BaseModel):
    full_name: str
    year_of_birth: int | None
    gender: str | None
    preferred_language: str
    home_district_id: uuid.UUID | None
    emergency_contact_phone: str | None


class ProfilePatch(BaseModel):
    full_name: str | None = Field(None, min_length=2, max_length=160)
    year_of_birth: int | None = Field(None, ge=1900, le=2100)
    gender: Literal["FEMALE", "MALE", "OTHER", "UNDISCLOSED"] | None = None
    preferred_language: Literal["en", "hi", "ur"] | None = None
    home_district_code: str | None = Field(None, max_length=16)
    emergency_contact_phone: str | None = Field(None, max_length=16)


class ConsentOut(BaseModel):
    id: uuid.UUID
    purpose: str
    policy_version: str
    granted_at: datetime
    recipient_hospital_id: uuid.UUID | None


class ConsentIn(BaseModel):
    purpose: Literal["LOCATION_FOR_SEARCH", "SMS_NOTIFICATIONS"]


def _out(p) -> ProfileOut:
    return ProfileOut(full_name=p.full_name, year_of_birth=p.year_of_birth, gender=p.gender,
                      preferred_language=p.preferred_language, home_district_id=p.home_district_id,
                      emergency_contact_phone=p.emergency_contact_phone)


@router.get("/patients/me", response_model=ProfileOut)
def me(principal: Patient, db: DB):
    return _out(service.get_profile(db, principal))


@router.patch("/patients/me", response_model=ProfileOut, summary="Update optional profile fields")
def patch_me(body: ProfilePatch, principal: Patient, db: DB):
    return _out(service.update_profile(db, principal, body.model_dump(exclude_unset=True)))


@router.get("/patients/me/abha", summary="Whether ABHA linking is available (ABDM integration status)")
def abha_status(principal: Patient):
    from . import abdm

    return abdm.status()


@router.get("/patients/me/consents", response_model=list[ConsentOut])
def consents(principal: Patient, db: DB):
    return [ConsentOut.model_validate(c, from_attributes=True) for c in service.active_consents(db, principal.user_id)]


@router.post("/patients/me/consents", response_model=ConsentOut, status_code=201)
def grant(body: ConsentIn, principal: Patient, db: DB):
    return ConsentOut.model_validate(service.grant(db, principal, body.purpose), from_attributes=True)


@router.delete("/patients/me/consents/{consent_id}", status_code=204, summary="Withdraw consent")
def withdraw(consent_id: uuid.UUID, principal: Patient, db: DB):
    service.withdraw(db, principal, consent_id)
