from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel
from sqlalchemy import select

from ..core import ratelimit
from ..core.config import get_settings
from ..core.context import current_client_ip
from ..core.deps import DB, CurrentPrincipal, OptionalPrincipal, require
from ..core.errors import NotFound
from ..core.rbac import Perm, Principal
from ..core.tenancy import authorize_hospital
from ..geo.models import District
from ..resources.models import ResourceType
from . import schemas, service
from .models import Department, HospitalVerification, ServiceType, Specialty

router = APIRouter(tags=["hospitals"])


class Page(BaseModel):
    items: list
    total: int
    limit: int
    offset: int


# ------------------------------------------------------------------ public catalogue
@router.get("/catalogue", summary="Districts, resource types, specialties and service types")
def catalogue(db: DB):
    return {
        "districts": [schemas.DistrictOut.model_validate(d).model_dump() | {"state_code": d.state_code}
                      for d in db.execute(select(District).order_by(District.division, District.name)).scalars()],
        "resource_types": [{"code": r.code, "name": r.name, "category": r.category,
                            "default_freshness_minutes": r.default_freshness_minutes, "is_critical": r.is_critical}
                           for r in db.execute(select(ResourceType).where(ResourceType.is_active.is_(True))
                                               .order_by(ResourceType.sort_order)).scalars()],
        "specialties": [{"code": s.code, "name": s.name}
                        for s in db.execute(select(Specialty).order_by(Specialty.sort_order)).scalars()],
        "service_types": [{"code": s.code, "name": s.name, "category": s.category}
                          for s in db.execute(select(ServiceType).order_by(ServiceType.sort_order)).scalars()],
    }


# ------------------------------------------------------------------ public registry
@router.get("/hospitals", summary="Public directory of verified hospitals")
def public_directory(db: DB, q: str | None = Query(None, max_length=100), district: str | None = None,
                     hospital_type: str | None = None, limit: int = Query(50, ge=1, le=200),
                     offset: int = Query(0, ge=0)):
    items, total = service.list_hospitals(db, q=q, district_code=district, statuses=["VERIFIED"],
                                          hospital_type=hospital_type, limit=limit, offset=offset)
    return Page(items=[schemas.HospitalPublic(**x) for x in service.to_public(db, items)], total=total,
                limit=limit, offset=offset)


@router.get("/hospitals/{hospital_id}", summary="Hospital profile (public for verified hospitals)")
def public_profile(hospital_id: uuid.UUID, db: DB, principal: OptionalPrincipal):
    h = service.get_hospital(db, hospital_id)
    can_admin = principal is not None and (principal.is_platform_admin()
                                           or principal.can_on_hospital(Perm.HOSPITAL_VIEW, h.id))
    if h.verification_status != "VERIFIED" and not can_admin:
        raise NotFound("Hospital not found")
    data = service.to_public(db, [h], admin=can_admin)[0]
    return schemas.HospitalAdminView(**data) if can_admin else schemas.HospitalPublic(**data)


@router.post("/hospital-registrations", status_code=201, summary="Apply to register a facility (public)")
def register(body: schemas.RegistrationRequest, db: DB):
    ratelimit.hit(f"hospital-registration:ip:{current_client_ip()}", 5, 3600)
    h = service.submit_registration(db, body)
    return {"hospital_id": h.id, "code": h.code, "verification_status": h.verification_status,
            "message": "Thank you. Our onboarding team will verify the facility and contact the applicant."}


# ------------------------------------------------------------------ "my" hospitals
@router.get("/my/hospitals", summary="Hospitals the current user can work in")
def my_hospitals(principal: CurrentPrincipal, db: DB):
    ids = {g.hospital_id for g in principal.grants if g.hospital_id}
    if not ids:
        return {"items": []}
    items, _ = service.list_hospitals(db, ids=ids, limit=200)
    roles = {g.hospital_id: g.role.value for g in principal.grants if g.hospital_id}
    return {"items": [schemas.HospitalAdminView(**x).model_dump() | {"my_role": roles[x["id"]]}
                      for x in service.to_public(db, items, admin=True)]}


# ------------------------------------------------------------------ platform administration
PlatformVerify = Annotated[Principal, Depends(require(Perm.PLATFORM_HOSPITALS_VERIFY))]
PlatformCreate = Annotated[Principal, Depends(require(Perm.PLATFORM_HOSPITALS_CREATE))]


@router.get("/admin/hospitals", summary="Onboarding & verification queue")
def admin_list(principal: PlatformVerify, db: DB, status: list[str] | None = Query(None),
               q: str | None = Query(None, max_length=100), district: str | None = None,
               limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)):
    items, total = service.list_hospitals(db, q=q, district_code=district, statuses=status, limit=limit,
                                          offset=offset)
    return Page(items=[schemas.HospitalAdminView(**x) for x in service.to_public(db, items, admin=True)],
                total=total, limit=limit, offset=offset)


@router.post("/admin/hospitals", status_code=201, response_model=schemas.HospitalAdminView,
             summary="Create a hospital record directly (platform operations)")
def admin_create(body: schemas.HospitalCreate, principal: PlatformCreate, db: DB):
    h = service.create_hospital(db, body, actor=principal, status="PENDING")
    db.commit()
    return schemas.HospitalAdminView(**service.to_public(db, [h], admin=True)[0])


@router.get("/admin/hospitals/{hospital_id}/verifications", summary="Verification history and evidence")
def admin_verifications(hospital_id: uuid.UUID, principal: PlatformVerify, db: DB):
    service.get_hospital(db, hospital_id)
    rows = db.execute(select(HospitalVerification).where(HospitalVerification.hospital_id == hospital_id)
                      .order_by(HospitalVerification.decided_at)).scalars()
    return {"items": [{"id": v.id, "from_status": v.from_status, "to_status": v.to_status, "notes": v.notes,
                       "evidence": v.evidence, "decided_by": v.decided_by, "decided_at": v.decided_at}
                      for v in rows]}


@router.post("/admin/hospitals/{hospital_id}/verification", summary="Verify, reject or suspend a hospital")
def admin_verify(hospital_id: uuid.UUID, body: schemas.VerificationDecision, principal: PlatformVerify, db: DB):
    h = service.get_hospital(db, hospital_id)
    h, url = service.decide_verification(db, principal, h, body, get_settings().public_app_url)
    return {"hospital_id": h.id, "verification_status": h.verification_status,
            "applicant_invited": url is not None, "invite_url": service.invite_url_for_response(url)}


@router.post("/admin/hospitals/{hospital_id}/admins", status_code=201, response_model=schemas.InviteResult,
             summary="Invite a hospital administrator")
def admin_invite_admin(hospital_id: uuid.UUID, body: schemas.StaffInvite, principal: PlatformVerify, db: DB):
    h = service.get_hospital(db, hospital_id)
    body = body.model_copy(update={"role": "HOSPITAL_ADMIN"})
    user, url = service.invite_staff(db, principal, h, body, get_settings().public_app_url)
    return schemas.InviteResult(user_id=user.id, status=user.status, invite_url=service.invite_url_for_response(url))


# ------------------------------------------------------------------ tenant: profile
@router.patch("/hospitals/{hospital_id}", response_model=schemas.HospitalAdminView,
              summary="Update hospital profile")
def update_profile(hospital_id: uuid.UUID, body: schemas.HospitalUpdate, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.HOSPITAL_PROFILE_MANAGE)
    h = service.update_profile(db, principal, h, body)
    return schemas.HospitalAdminView(**service.to_public(db, [h], admin=True)[0])


# ------------------------------------------------------------------ tenant: departments
@router.get("/hospitals/{hospital_id}/publication", summary="What this hospital publishes (and the fixed minimum)")
def get_publication(hospital_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    from . import publication

    h = authorize_hospital(db, principal, hospital_id, Perm.HOSPITAL_VIEW)
    return {"settings": publication.effective(h.publication).model_dump(),
            "always_public": publication.ALWAYS_PUBLIC}


@router.put("/hospitals/{hospital_id}/publication", summary="Choose what the public sees (hospital admins)")
def put_publication(hospital_id: uuid.UUID, body: dict, principal: CurrentPrincipal, db: DB):
    from ..audit import service as audit
    from ..core.errors import ValidationFailed
    from . import publication

    h = authorize_hospital(db, principal, hospital_id, Perm.HOSPITAL_PROFILE_MANAGE)
    try:
        new = publication.Publication(**body)
    except ValueError as exc:
        raise ValidationFailed("Invalid publication settings", code="PUBLICATION_INVALID",
                               details={"error": str(exc)[:300]}) from exc
    before = publication.effective(h.publication).model_dump()
    h.publication = new.model_dump()
    audit.record(db, action="hospital.publication_changed", entity_type="hospital", entity_id=h.id,
                 principal=principal, hospital_id=h.id, before=before, after=h.publication)
    db.commit()
    return {"settings": h.publication, "always_public": publication.ALWAYS_PUBLIC}


@router.get("/hospitals/{hospital_id}/departments", response_model=list[schemas.DepartmentOut])
def list_departments(hospital_id: uuid.UUID, db: DB, principal: OptionalPrincipal):
    h = service.get_hospital(db, hospital_id)
    if h.verification_status != "VERIFIED":
        if principal is None:
            raise NotFound("Hospital not found")
        authorize_hospital(db, principal, hospital_id, Perm.HOSPITAL_VIEW)
    return db.execute(select(Department).where(Department.hospital_id == hospital_id)
                      .order_by(Department.name)).scalars().all()


@router.post("/hospitals/{hospital_id}/departments", status_code=201, response_model=schemas.DepartmentOut)
def create_department(hospital_id: uuid.UUID, body: schemas.DepartmentIn, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.HOSPITAL_PROFILE_MANAGE)
    return service.upsert_department(db, principal, h, body)


@router.put("/hospitals/{hospital_id}/departments/{department_id}", response_model=schemas.DepartmentOut)
def update_department(hospital_id: uuid.UUID, department_id: uuid.UUID, body: schemas.DepartmentIn,
                      principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.HOSPITAL_PROFILE_MANAGE)
    return service.upsert_department(db, principal, h, body, department_id)


# ------------------------------------------------------------------ tenant: services (capabilities)
@router.put("/hospitals/{hospital_id}/services/{service_code}", summary="Declare or update a service's status")
def put_service(hospital_id: uuid.UUID, service_code: str, body: schemas.ServiceUpdate,
                principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.SERVICES_MANAGE)
    hs = service.set_service(db, principal, h, service_code, body)
    return {"service_code": hs.service_code, "status": hs.status, "is_24x7": hs.is_24x7, "notes": hs.notes,
            "reported_at": hs.reported_at}


@router.delete("/hospitals/{hospital_id}/services/{service_code}", status_code=204)
def delete_service(hospital_id: uuid.UUID, service_code: str, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.SERVICES_MANAGE)
    service.remove_service(db, principal, h, service_code)
    return Response(status_code=204)


# ------------------------------------------------------------------ tenant: staff
@router.get("/hospitals/{hospital_id}/staff", response_model=list[schemas.StaffOut])
def staff(hospital_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.HOSPITAL_STAFF_MANAGE)
    return service.list_staff(db, h)


@router.post("/hospitals/{hospital_id}/staff", status_code=201, response_model=schemas.InviteResult)
def invite(hospital_id: uuid.UUID, body: schemas.StaffInvite, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.HOSPITAL_STAFF_MANAGE)
    user, url = service.invite_staff(db, principal, h, body, get_settings().public_app_url)
    return schemas.InviteResult(user_id=user.id, status=user.status, invite_url=service.invite_url_for_response(url))


@router.delete("/hospitals/{hospital_id}/staff/{assignment_id}", status_code=204)
def remove(hospital_id: uuid.UUID, assignment_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    h = authorize_hospital(db, principal, hospital_id, Perm.HOSPITAL_STAFF_MANAGE)
    service.remove_staff(db, principal, h, assignment_id)
    return Response(status_code=204)


