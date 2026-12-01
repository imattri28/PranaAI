from __future__ import annotations

import re
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from .models import HOSPITAL_TYPES, OWNERSHIP_TYPES

HospitalType = Literal[HOSPITAL_TYPES]  # type: ignore[valid-type]
Ownership = Literal[OWNERSHIP_TYPES]  # type: ignore[valid-type]
_PHONE = re.compile(r"^\+?[0-9][0-9 \-]{6,18}$")
_HHMM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
_DAYS = {"mon", "tue", "wed", "thu", "fri", "sat", "sun"}


def _phone(v: str | None) -> str | None:
    if v is None or v == "":
        return None
    if not _PHONE.match(v):
        raise ValueError("Enter a valid phone number")
    return re.sub(r"[ \-]", "", v)


def _validate_hours(v):
    if v is None:
        return v
    for day, windows in v.items():
        if day not in _DAYS:
            raise ValueError(f"Unknown day '{day}'")
        for start, end in windows:
            if not (_HHMM.match(start) and _HHMM.match(end)) or start >= end:
                raise ValueError(f"Invalid window {start}-{end} on {day}")
    return v


class Point(BaseModel):
    lat: float = Field(ge=6.0, le=37.6, description="Latitude (India bounding box)")
    lon: float = Field(ge=68.0, le=97.5, description="Longitude (India bounding box)")


class HospitalBase(BaseModel):
    name: str = Field(min_length=3, max_length=200)
    registration_number: str | None = Field(None, max_length=80)
    hospital_type: HospitalType
    ownership: Ownership
    address_line: str = Field(min_length=3, max_length=300)
    city: str = Field(min_length=2, max_length=120)
    pincode: str | None = Field(None, pattern=r"^[1-9][0-9]{5}$")
    district_code: str = Field(min_length=3, max_length=16)
    location: Point
    phone: str | None = None
    emergency_phone: str | None = None
    email: EmailStr | None = None
    website: str | None = Field(None, max_length=300, pattern=r"^https?://")
    is_24x7: bool = False
    operating_hours: dict[str, list[tuple[str, str]]] | None = None

    @field_validator("phone", "emergency_phone")
    @classmethod
    def _phones(cls, v):
        return _phone(v)

    @field_validator("operating_hours")
    @classmethod
    def _hours(cls, v):
        return _validate_hours(v)


class HospitalCreate(HospitalBase):
    pass


class HospitalUpdate(BaseModel):
    name: str | None = Field(None, min_length=3, max_length=200)
    address_line: str | None = Field(None, min_length=3, max_length=300)
    city: str | None = Field(None, min_length=2, max_length=120)
    pincode: str | None = Field(None, pattern=r"^[1-9][0-9]{5}$")
    location: Point | None = None
    phone: str | None = None
    emergency_phone: str | None = None
    email: EmailStr | None = None
    website: str | None = Field(None, max_length=300, pattern=r"^https?://")
    is_24x7: bool | None = None
    operating_hours: dict[str, list[tuple[str, str]]] | None = None

    @field_validator("phone", "emergency_phone")
    @classmethod
    def _phones(cls, v):
        return _phone(v)

    @field_validator("operating_hours")
    @classmethod
    def _hours(cls, v):
        return _validate_hours(v)


class Applicant(BaseModel):
    full_name: str = Field(min_length=2, max_length=160)
    email: EmailStr
    phone: str = Field(min_length=10, max_length=16)
    designation: str = Field(min_length=2, max_length=120)


class RegistrationRequest(BaseModel):
    hospital: HospitalCreate
    applicant: Applicant
    declaration: bool = Field(description="Applicant confirms they are authorised to register this facility")
    directory_facility_id: uuid.UUID | None = Field(
        None, description="The OpenStreetMap listing this registration claims (from GET /directory/{id})")


class DistrictOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    code: str
    name: str
    division: str | None = None


class ServiceOut(BaseModel):
    service_code: str
    name: str
    category: str
    status: str
    is_24x7: bool
    notes: str | None
    reported_at: datetime


class HospitalPublic(BaseModel):
    id: uuid.UUID
    code: str
    name: str
    hospital_type: str
    ownership: str
    address_line: str
    city: str
    pincode: str | None
    state_code: str
    district: DistrictOut
    location: Point
    phone: str | None
    emergency_phone: str | None
    email: str | None
    website: str | None
    is_24x7: bool
    operating_hours: dict | None
    verification_status: str
    is_synthetic: bool
    services: list[ServiceOut] = []


class HospitalAdminView(HospitalPublic):
    registration_number: str | None
    hfr_id: str | None
    verified_at: datetime | None
    is_active: bool
    created_at: datetime
    # The OpenStreetMap listing this hospital claimed, with the distance between the two locations.
    claimed_listing: dict | None = None


class VerificationDecision(BaseModel):
    to_status: Literal["UNDER_REVIEW", "VERIFIED", "REJECTED", "SUSPENDED"]
    notes: str | None = Field(None, max_length=2000)


class DepartmentIn(BaseModel):
    specialty_code: str = Field(max_length=32)
    name: str = Field(min_length=2, max_length=160)
    phone: str | None = None
    is_active: bool = True
    @field_validator("phone")
    @classmethod
    def _phones(cls, v):
        return _phone(v)


class DepartmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    specialty_code: str
    name: str
    phone: str | None
    is_active: bool


class ServiceUpdate(BaseModel):
    status: Literal["AVAILABLE", "LIMITED", "UNAVAILABLE"]
    is_24x7: bool = False
    notes: str | None = Field(None, max_length=500)


class StaffInvite(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=160)
    role: Literal["HOSPITAL_ADMIN", "HOSPITAL_STAFF"] = "HOSPITAL_STAFF"


class StaffOut(BaseModel):
    assignment_id: uuid.UUID
    user_id: uuid.UUID
    full_name: str
    email: str | None
    role: str
    status: str
    mfa_enabled: bool
    granted_at: datetime


class InviteResult(BaseModel):
    user_id: uuid.UUID
    status: str
    invite_url: str | None = Field(None, description="Returned only in development environments")
