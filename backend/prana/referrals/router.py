from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select

from ..core import ratelimit
from ..core.context import current_client_ip
from ..core.deps import DB, CurrentPrincipal, require
from ..core.rbac import Perm, Principal
from ..core.tenancy import authorize_hospital
from ..matching import rules
from ..matching import service as matching
from . import service
from .models import ReferralRequest

router = APIRouter(tags=["discovery & referrals"])
Patient = Annotated[Principal, Depends(require(Perm.REFERRAL_CREATE))]
ReferralStatus = Literal["SUBMITTED", "ACKNOWLEDGED", "CONFIRMED", "DECLINED", "EXPIRED", "CANCELLED"]


# ------------------------------------------------------------------ discovery (public)
class Location(BaseModel):
    lat: float = Field(ge=6.0, le=37.6)
    lon: float = Field(ge=68.0, le=97.5)


class DiscoverIn(BaseModel):
    location: Location
    need_code: str | None = Field(None, max_length=40)
    specialty: str | None = Field(None, max_length=32)
    services: list[str] = Field(default_factory=list, max_length=10)
    resources: list[str] = Field(default_factory=list, max_length=10)
    symptoms_text: str | None = Field(None, max_length=1000)
    radius_km: float = Field(75, ge=1, le=300)
    limit: int = Field(10, ge=1, le=50)

    @model_validator(mode="after")
    def _known_need(self):
        if self.need_code and self.need_code not in rules.NEEDS:
            raise ValueError(f"Unknown need_code '{self.need_code}'")
        return self


@router.get("/matching/ruleset", summary="Red-flag rules & needs (clients evaluate red flags offline)")
def ruleset():
    return rules.public_ruleset()


@router.post("/discover", summary="Find suitable verified hospitals (explainable ranking)")
def discover(body: DiscoverIn, db: DB):
    ratelimit.hit(f"discover:ip:{current_client_ip()}", 60, 60)
    q = matching.Query(lat=body.location.lat, lon=body.location.lon, need_code=body.need_code,
                       specialty=body.specialty, services=[s.upper() for s in body.services],
                       resources=[r.upper() for r in body.resources], symptoms_text=body.symptoms_text,
                       radius_km=body.radius_km, limit=body.limit)
    return matching.discover(db, q)


@router.get("/route", summary="Road route between two points on the J&K network (for drawing on the map)")
def road_route(from_lat: float = Query(ge=6.0, le=37.6), from_lon: float = Query(ge=68.0, le=97.5),
               to_lat: float = Query(ge=6.0, le=37.6), to_lon: float = Query(ge=68.0, le=97.5)):
    from ..geo import routing

    ratelimit.hit(f"route:ip:{current_client_ip()}", 120, 60)
    return routing.route((from_lat, from_lon), (to_lat, to_lon))


@router.get("/directory/stats", summary="How many real hospitals are listed from OpenStreetMap")
def directory_stats(db: DB):
    from ..directory import service as directory

    return directory.stats(db)


@router.get("/directory/{facility_id}", summary="One OpenStreetMap listing, for claiming it (public)")
def directory_listing(facility_id: uuid.UUID, db: DB):
    from ..directory import service as directory

    return directory.listing(db, facility_id)


# ------------------------------------------------------------------ patient referrals
class ReferralIn(BaseModel):
    hospital_id: uuid.UUID
    need_code: str | None = Field(None, max_length=40)
    specialty_code: str | None = Field(None, max_length=32)
    required_resources: list[str] = Field(default_factory=list, max_length=10)
    required_services: list[str] = Field(default_factory=list, max_length=10)
    urgency: Literal["ROUTINE", "URGENT", "EMERGENCY"] = "ROUTINE"
    patient_note: str | None = Field(None, max_length=1000)
    contact_phone: str | None = Field(None, max_length=16)
    share_consent: bool = Field(False, description="Patient agrees to share name, phone & note with this hospital")
    assessment_id: uuid.UUID | None = Field(None, description="Symptom intake to share with this hospital")
    bed_hold_requested: bool = Field(False, description="Ask the hospital to hold a bed (only staff can place it)")
    client_request_id: str | None = Field(None, max_length=64, pattern=r"^[A-Za-z0-9_-]{8,64}$",
                                          description="Idempotency key: retries return the original request")
    notify_family: bool = Field(False, description="SMS the patient's family contacts (urgent/emergency only)")


@router.post("/referrals", status_code=201, summary="Ask a hospital to confirm it can receive you")
def create(body: ReferralIn, principal: Patient, db: DB):
    from ..identity.service import normalise_phone

    ratelimit.hit(f"referral:user:{principal.user_id}", 10, 3600)
    data = body.model_dump()
    if not body.need_code and body.assessment_id:
        from ..triage import service as triage

        data["need_code"] = triage.get_own(db, principal, body.assessment_id).need_code
    need = rules.NEEDS.get(data["need_code"] or "")
    if need:
        data["specialty_code"] = data["specialty_code"] or need.specialty
        data["required_resources"] = sorted(set(data["required_resources"]) | set(need.resources))
        data["required_services"] = sorted(set(data["required_services"]) | set(need.services))
    if body.contact_phone:
        data["contact_phone"] = normalise_phone(body.contact_phone)
    r, created = service.submit_tracked(db, principal, data)
    out = service.serialise(db, r, for_hospital=False)
    # Only for a newly created request: an idempotent retry must not text the family twice.
    if body.notify_family and created and r.urgency in ("URGENT", "EMERGENCY"):
        from ..appointments import service as appointments
        from ..hospitals.models import Hospital

        out["family_notified"] = appointments.notify_family(db, principal, hospital=db.get(Hospital, r.hospital_id),
                                                            reference=r.reference, urgency=r.urgency)
        db.commit()
    return out


@router.get("/referrals/mine")
def mine(principal: Patient, db: DB):
    rows = db.execute(select(ReferralRequest).where(ReferralRequest.patient_user_id == principal.user_id)
                      .order_by(ReferralRequest.created_at.desc()).limit(50)).scalars().all()
    for r in rows:
        service._expire_if_due(db, r)
    db.commit()
    return {"items": [service.serialise(db, r, for_hospital=False) for r in rows]}


@router.get("/referrals/{referral_id}")
def get_one(referral_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    r = service.get_for(db, principal, referral_id)
    if service._expire_if_due(db, r):
        db.commit()
    return service.serialise(db, r, for_hospital=r.patient_user_id != principal.user_id)


@router.post("/referrals/{referral_id}/cancel")
def cancel(referral_id: uuid.UUID, principal: Patient, db: DB):
    return service.serialise(db, service.cancel(db, principal, referral_id), for_hospital=False)


# ------------------------------------------------------------------ hospital side
class ResponseIn(BaseModel):
    decision: Literal["CONFIRMED", "DECLINED"]
    note: str | None = Field(None, max_length=1000)
    decline_reason: Literal["NO_BED", "NO_SPECIALIST", "NO_EQUIPMENT", "NOT_APPROPRIATE", "REFER_ELSEWHERE",
                            "OTHER"] | None = None
    hold_resource_code: str | None = Field(None, max_length=32,
                                           description="When confirming: hold one bed of this type (reserved +1)")


class HoldReleaseIn(BaseModel):
    reason: Literal["ARRIVED", "RELEASED", "NO_SHOW"]


class ActionIn(BaseModel):
    kind: Literal["CONTACTED", "INFO_REQUESTED", "NOTE"]
    note: str | None = Field(None, max_length=1000)


@router.get("/hospitals/{hospital_id}/referrals", summary="Incoming patient requests")
def incoming(hospital_id: uuid.UUID, principal: CurrentPrincipal, db: DB,
             status: ReferralStatus | None = None,
             limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)):
    h = authorize_hospital(db, principal, hospital_id, Perm.REFERRALS_RESPOND)
    rows, total = service.list_for_hospital(db, h, status, limit, offset)
    return {"items": [service.serialise(db, r, for_hospital=True) for r in rows], "total": total}


@router.post("/hospitals/{hospital_id}/referrals/{referral_id}/acknowledge")
def acknowledge(hospital_id: uuid.UUID, referral_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.REFERRALS_RESPOND)
    return service.serialise(db, service.acknowledge(db, principal, h, referral_id), for_hospital=True)


@router.post("/hospitals/{hospital_id}/referrals/{referral_id}/respond", summary="Confirm or decline")
def respond(hospital_id: uuid.UUID, referral_id: uuid.UUID, body: ResponseIn, principal: CurrentPrincipal,
            db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.REFERRALS_RESPOND)
    r = service.respond(db, principal, h, referral_id, decision=body.decision, note=body.note,
                        decline_reason=body.decline_reason,
                        hold_resource_code=body.hold_resource_code.upper() if body.hold_resource_code else None)
    return service.serialise(db, r, for_hospital=True)


@router.get("/hospitals/{hospital_id}/referrals/bed-options", summary="Bed types that can be held right now")
def bed_options(hospital_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.REFERRALS_RESPOND)
    return {"items": service.bed_options(db, h)}


@router.post("/hospitals/{hospital_id}/referrals/{referral_id}/release-hold", summary="End a bed hold")
def release_hold(hospital_id: uuid.UUID, referral_id: uuid.UUID, body: HoldReleaseIn,
                 principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.REFERRALS_RESPOND)
    return service.serialise(db, service.release_hold_for_hospital(db, principal, h, referral_id, body.reason),
                             for_hospital=True)


@router.post("/hospitals/{hospital_id}/referrals/{referral_id}/actions",
             summary="Record contact, ask for more information, or add an internal note")
def action(hospital_id: uuid.UUID, referral_id: uuid.UUID, body: ActionIn, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.REFERRALS_RESPOND)
    return service.serialise(db, service.hospital_action(db, principal, h, referral_id, kind=body.kind,
                                                         note=body.note), for_hospital=True)
