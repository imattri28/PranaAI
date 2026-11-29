"""Hospital registry: onboarding, verification workflow, profile, departments, services, staff."""

from __future__ import annotations

import uuid
from typing import Any

from geoalchemy2 import Geometry
from sqlalchemy import cast, func, or_, select
from sqlalchemy.orm import Session

from ..audit import service as audit
from ..core.config import get_settings
from ..core.errors import Conflict, NotFound, ValidationFailed
from ..core.events import emit
from ..core.rbac import Principal, Role
from ..core.security import utcnow
from ..geo.models import District
from . import publication, schemas
from .models import Department, Hospital, HospitalService, HospitalVerification, ServiceType, Specialty

# Allowed verification transitions (platform operations only).
TRANSITIONS: dict[str, set[str]] = {
    "PENDING": {"UNDER_REVIEW", "VERIFIED", "REJECTED"},
    "UNDER_REVIEW": {"VERIFIED", "REJECTED"},
    "VERIFIED": {"SUSPENDED"},
    "SUSPENDED": {"VERIFIED", "REJECTED"},
    "REJECTED": {"UNDER_REVIEW"},
}
PROFILE_FIELDS = ["name", "address_line", "city", "pincode", "phone", "emergency_phone", "email", "website",
                  "is_24x7", "operating_hours"]


def point_wkt(p: schemas.Point) -> str:
    return f"SRID=4326;POINT({p.lon} {p.lat})"


def coords(db: Session, hospital_ids: list[uuid.UUID]) -> dict[uuid.UUID, tuple[float, float]]:
    if not hospital_ids:
        return {}
    geom = cast(Hospital.location, Geometry)
    rows = db.execute(select(Hospital.id, func.ST_Y(geom), func.ST_X(geom)).where(Hospital.id.in_(hospital_ids)))
    return {r[0]: (r[1], r[2]) for r in rows}


def _district(db: Session, code: str) -> District:
    d = db.execute(select(District).where(District.code == code)).scalar_one_or_none()
    if d is None:
        raise ValidationFailed(f"Unknown district '{code}'", code="DISTRICT_UNKNOWN")
    return d


def _next_code(db: Session, district: District) -> str:
    prefix = f"{district.code}-"
    n = db.execute(select(func.count()).select_from(Hospital).where(Hospital.code.like(prefix + "%"))).scalar_one()
    for i in range(n + 1, n + 1000):
        code = f"{prefix}{i:04d}"
        if db.execute(select(Hospital.id).where(Hospital.code == code)).first() is None:
            return code
    raise Conflict("Could not allocate a hospital code")  # pragma: no cover


def create_hospital(db: Session, data: schemas.HospitalCreate, *, actor: Principal | None,
                    status: str = "PENDING", is_synthetic: bool = False, evidence: dict | None = None) -> Hospital:
    district = _district(db, data.district_code)
    if data.registration_number:
        clash = db.execute(select(Hospital.id).where(Hospital.state_code == district.state_code,
                                                     Hospital.registration_number == data.registration_number)).first()
        if clash:
            raise Conflict("A hospital with this registration number is already registered",
                           code="HOSPITAL_DUPLICATE")
    h = Hospital(
        code=_next_code(db, district), name=data.name.strip(), registration_number=data.registration_number,
        hospital_type=data.hospital_type, ownership=data.ownership, address_line=data.address_line,
        city=data.city, pincode=data.pincode, state_code=district.state_code, district_id=district.id,
        location=point_wkt(data.location), phone=data.phone, emergency_phone=data.emergency_phone,
        email=str(data.email) if data.email else None, website=data.website, is_24x7=data.is_24x7,
        operating_hours=data.operating_hours, verification_status=status, is_synthetic=is_synthetic,
    )
    db.add(h)
    db.flush()
    db.add(HospitalVerification(hospital_id=h.id, from_status=None, to_status=status, evidence=evidence,
                                decided_by=actor.user_id if actor else None, notes="Created"))
    audit.record(db, action="hospital.created", entity_type="hospital", entity_id=h.id, principal=actor,
                 hospital_id=h.id, after=audit.snapshot(h, ["code", "name", "hospital_type", "verification_status"]),
                 actor_type=None if actor else "SYSTEM")
    return h


def submit_registration(db: Session, req: schemas.RegistrationRequest) -> Hospital:
    if not req.declaration:
        raise ValidationFailed("Please confirm you are authorised to register this facility",
                               code="DECLARATION_REQUIRED")
    from ..identity.service import normalise_email, normalise_phone

    applicant = req.applicant.model_dump()
    applicant["email"] = normalise_email(str(req.applicant.email))
    applicant["phone"] = normalise_phone(req.applicant.phone)
    evidence: dict[str, Any] = {"applicant": applicant}
    claim = _claimable_listing(db, req.directory_facility_id) if req.directory_facility_id else None
    if claim is not None:
        listing, lat, lon = claim
        from ..geo.routing import haversine_km

        evidence["claim"] = {"directory_facility_id": str(listing.id), "source": listing.source,
                             "source_ref": listing.source_ref, "listing_name": listing.name,
                             "distance_m": round(haversine_km(lat, lon, req.hospital.location.lat,
                                                              req.hospital.location.lon) * 1000)}
    h = create_hospital(db, req.hospital, actor=None, status="PENDING", evidence=evidence)
    if claim is not None:
        h.claimed_directory_id = claim[0].id
    db.commit()
    return h


CLAIM_WARN_DISTANCE_M = 500


def _claimable_listing(db: Session, listing_id: uuid.UUID):
    """The listing and its coordinates, if it can be claimed: active, not yet linked, no open application."""
    from sqlalchemy import func

    from ..directory.models import DirectoryFacility

    row = db.execute(select(DirectoryFacility, func.ST_Y(func.Geometry(DirectoryFacility.location)),
                            func.ST_X(func.Geometry(DirectoryFacility.location)))
                     .where(DirectoryFacility.id == listing_id)).first()
    if row is None or not row[0].is_active:
        raise NotFound("Listing not found")
    listing = row[0]
    if listing.linked_hospital_id is not None:
        raise Conflict("This hospital is already on Prana AI", code="CLAIM_ALREADY_LINKED")
    open_claim = db.execute(select(Hospital.id).where(
        Hospital.claimed_directory_id == listing.id,
        Hospital.verification_status.in_(("PENDING", "UNDER_REVIEW")))).first()
    if open_claim:
        raise Conflict("An application for this hospital is already being reviewed", code="CLAIM_PENDING")
    return listing, row[1], row[2]


def claim_info(db: Session, h: Hospital) -> dict[str, Any] | None:
    if not h.claimed_directory_id:
        return None
    from ..directory.models import DirectoryFacility

    listing = db.get(DirectoryFacility, h.claimed_directory_id)
    if listing is None:
        return None
    first = db.execute(select(HospitalVerification).where(HospitalVerification.hospital_id == h.id)
                       .order_by(HospitalVerification.decided_at.asc()).limit(1)).scalar_one_or_none()
    claim = ((first.evidence or {}).get("claim") if first else None) or {}
    kind, num = listing.source_ref[:1], listing.source_ref[1:]
    osm_type = {"n": "node", "w": "way", "r": "relation"}.get(kind)
    distance = claim.get("distance_m")
    return {"id": listing.id, "name": listing.name, "source": listing.source, "source_ref": listing.source_ref,
            "url": f"https://www.openstreetmap.org/{osm_type}/{num}" if osm_type else None,
            "distance_m": distance, "far": distance is not None and distance > CLAIM_WARN_DISTANCE_M,
            "linked": listing.linked_hospital_id == h.id}


def get_hospital(db: Session, hospital_id: uuid.UUID) -> Hospital:
    h = db.get(Hospital, hospital_id)
    if h is None:
        raise NotFound("Hospital not found")
    return h


def to_public(db: Session, hospitals: list[Hospital], *, admin: bool = False) -> list[dict[str, Any]]:
    ids = [h.id for h in hospitals]
    pts = coords(db, ids)
    districts = {d.id: d for d in db.execute(select(District).where(
        District.id.in_({h.district_id for h in hospitals}))).scalars()} if hospitals else {}
    services: dict[uuid.UUID, list[dict]] = {i: [] for i in ids}
    if ids:
        rows = db.execute(select(HospitalService, ServiceType).join(
            ServiceType, ServiceType.code == HospitalService.service_code).where(HospitalService.hospital_id.in_(ids))
            .order_by(ServiceType.sort_order))
        for hs, st in rows:
            services[hs.hospital_id].append({"service_code": hs.service_code, "name": st.name, "category": st.category,
                                             "status": hs.status, "is_24x7": hs.is_24x7, "notes": hs.notes,
                                             "reported_at": hs.reported_at})
    out = []
    for h in hospitals:
        lat, lon = pts.get(h.id, (0.0, 0.0))
        item: dict[str, Any] = {
            "id": h.id, "code": h.code, "name": h.name, "hospital_type": h.hospital_type, "ownership": h.ownership,
            "address_line": h.address_line, "city": h.city, "pincode": h.pincode, "state_code": h.state_code,
            "district": districts[h.district_id], "location": {"lat": lat, "lon": lon}, "phone": h.phone,
            "emergency_phone": h.emergency_phone, "email": h.email, "website": h.website, "is_24x7": h.is_24x7,
            "operating_hours": h.operating_hours, "verification_status": h.verification_status,
            "is_synthetic": h.is_synthetic, "services": services[h.id],
        }
        if admin:
            item.update(registration_number=h.registration_number, hfr_id=h.hfr_id, verified_at=h.verified_at,
                        is_active=h.is_active, created_at=h.created_at, claimed_listing=claim_info(db, h))
        else:
            item = publication.filter_profile(item, publication.effective(h.publication))
        out.append(item)
    return out


def list_hospitals(db: Session, *, q: str | None = None, district_code: str | None = None,
                   statuses: list[str] | None = None, hospital_type: str | None = None,
                   ids: set[uuid.UUID] | None = None, limit: int = 50, offset: int = 0) -> tuple[list[Hospital], int]:
    stmt = select(Hospital).where(Hospital.is_active.is_(True))
    if statuses:
        stmt = stmt.where(Hospital.verification_status.in_(statuses))
    if ids is not None:
        stmt = stmt.where(Hospital.id.in_(ids))
    if district_code:
        stmt = stmt.join(District, District.id == Hospital.district_id).where(District.code == district_code)
    if hospital_type:
        stmt = stmt.where(Hospital.hospital_type == hospital_type)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Hospital.name.ilike(like), Hospital.city.ilike(like), Hospital.code.ilike(like)))
    total = db.execute(select(func.count()).select_from(stmt.subquery())).scalar_one()
    rows = db.execute(stmt.order_by(Hospital.name).limit(limit).offset(offset)).scalars().all()
    return list(rows), total


def update_profile(db: Session, principal: Principal, h: Hospital, data: schemas.HospitalUpdate) -> Hospital:
    before = audit.snapshot(h, PROFILE_FIELDS)
    changes = data.model_dump(exclude_unset=True)
    loc = changes.pop("location", None)
    for k, v in changes.items():
        setattr(h, k, str(v) if k == "email" and v else v)
    if loc is not None:
        h.location = point_wkt(schemas.Point(**loc))
    audit.record(db, action="hospital.profile_updated", entity_type="hospital", entity_id=h.id, principal=principal,
                 hospital_id=h.id, before=before, after=audit.snapshot(h, PROFILE_FIELDS),
                 meta={"location_changed": loc is not None})
    db.commit()
    return h


def decide_verification(db: Session, principal: Principal, h: Hospital, decision: schemas.VerificationDecision,
                        base_url: str) -> tuple[Hospital, str | None]:
    current = h.verification_status
    if decision.to_status not in TRANSITIONS[current]:
        raise Conflict(f"Cannot move a {current} hospital to {decision.to_status}", code="INVALID_TRANSITION",
                       details={"allowed": sorted(TRANSITIONS[current])})
    if decision.to_status in ("REJECTED", "SUSPENDED") and not (decision.notes or "").strip():
        raise ValidationFailed("A reason is required", code="REASON_REQUIRED")
    h.verification_status = decision.to_status
    if decision.to_status == "VERIFIED":
        h.verified_at, h.verified_by = utcnow(), principal.user_id
        if h.claimed_directory_id:
            # The claimed OpenStreetMap listing is now represented by this connected hospital.
            from ..directory.models import DirectoryFacility

            listing = db.get(DirectoryFacility, h.claimed_directory_id)
            if listing is not None and listing.linked_hospital_id in (None, h.id):
                listing.linked_hospital_id = h.id
    db.add(HospitalVerification(hospital_id=h.id, from_status=current, to_status=decision.to_status,
                                notes=decision.notes, decided_by=principal.user_id))
    audit.record(db, action="hospital.verification_changed", entity_type="hospital", entity_id=h.id,
                 principal=principal, hospital_id=h.id, before={"status": current},
                 after={"status": decision.to_status}, meta={"notes": decision.notes})
    emit(db, "hospital.verification_changed", {"hospital_id": str(h.id), "status": decision.to_status},
         hospital_id=h.id, district_id=h.district_id)

    invite_url = None
    if decision.to_status == "VERIFIED" and current in ("PENDING", "UNDER_REVIEW"):
        invite_url = _invite_applicant(db, principal, h, base_url)
    db.commit()
    return h, invite_url


def _invite_applicant(db: Session, principal: Principal, h: Hospital, base_url: str) -> str | None:
    from ..identity import service as identity
    from ..identity.models import RoleAssignment

    first = db.execute(select(HospitalVerification).where(HospitalVerification.hospital_id == h.id)
                       .order_by(HospitalVerification.decided_at.asc()).limit(1)).scalar_one()
    applicant = (first.evidence or {}).get("applicant")
    if not applicant:
        return None
    has_admin = db.execute(select(RoleAssignment.id).where(RoleAssignment.hospital_id == h.id,
                                                           RoleAssignment.role == Role.HOSPITAL_ADMIN.value,
                                                           RoleAssignment.revoked_at.is_(None))).first()
    if has_admin:
        return None
    user, token = identity.create_staff_user(db, actor=principal, email=applicant["email"],
                                             full_name=applicant["full_name"], role=Role.HOSPITAL_ADMIN,
                                             hospital_id=h.id)
    return identity.send_invite(user, token, base_url)


# ------------------------------------------------------------------ departments & services
def _specialty(db: Session, code: str) -> Specialty:
    s = db.get(Specialty, code)
    if s is None:
        raise ValidationFailed(f"Unknown specialty '{code}'", code="SPECIALTY_UNKNOWN")
    return s


def upsert_department(db: Session, principal: Principal, h: Hospital, data: schemas.DepartmentIn,
                      department_id: uuid.UUID | None = None) -> Department:
    _specialty(db, data.specialty_code)
    if department_id:
        dep = db.get(Department, department_id)
        if dep is None or dep.hospital_id != h.id:
            raise NotFound("Department not found")
        before = audit.snapshot(dep, ["specialty_code", "name", "phone", "is_active"])
    else:
        dep, before = Department(hospital_id=h.id), None
        db.add(dep)
    dep.specialty_code, dep.name, dep.phone, dep.is_active = data.specialty_code, data.name.strip(), data.phone, \
        data.is_active
    db.flush()
    audit.record(db, action="department.saved", entity_type="department", entity_id=dep.id, principal=principal,
                 hospital_id=h.id, before=before, after=audit.snapshot(dep, ["specialty_code", "name", "is_active"]))
    db.commit()
    return dep


def set_service(db: Session, principal: Principal, h: Hospital, service_code: str, data: schemas.ServiceUpdate,
                source: str = "PORTAL") -> HospitalService:
    if db.get(ServiceType, service_code) is None:
        raise ValidationFailed(f"Unknown service '{service_code}'", code="SERVICE_UNKNOWN")
    hs = db.execute(select(HospitalService).where(HospitalService.hospital_id == h.id,
                                                  HospitalService.service_code == service_code)
                    .with_for_update()).scalar_one_or_none()
    before = audit.snapshot(hs, ["status", "is_24x7", "notes"]) if hs else None
    if hs is None:
        hs = HospitalService(hospital_id=h.id, service_code=service_code)
        db.add(hs)
    hs.status, hs.is_24x7, hs.notes, hs.source = data.status, data.is_24x7, data.notes, source
    hs.reported_at, hs.reported_by = utcnow(), principal.actor_label
    db.flush()
    audit.record(db, action="service.updated", entity_type="hospital_service", entity_id=hs.id, principal=principal,
                 hospital_id=h.id, before=before, after=audit.snapshot(hs, ["service_code", "status", "is_24x7"]))
    emit(db, "service.updated", {"hospital_id": str(h.id), "service_code": service_code, "status": data.status},
         hospital_id=h.id, district_id=h.district_id)
    db.commit()
    return hs


def remove_service(db: Session, principal: Principal, h: Hospital, service_code: str) -> None:
    hs = db.execute(select(HospitalService).where(HospitalService.hospital_id == h.id,
                                                  HospitalService.service_code == service_code)).scalar_one_or_none()
    if hs is None:
        raise NotFound("Service not offered by this hospital")
    audit.record(db, action="service.removed", entity_type="hospital_service", entity_id=hs.id, principal=principal,
                 hospital_id=h.id, before={"service_code": service_code, "status": hs.status})
    db.delete(hs)
    db.commit()


# ------------------------------------------------------------------ staff
def list_staff(db: Session, h: Hospital) -> list[dict[str, Any]]:
    from ..identity.models import RoleAssignment, User

    rows = db.execute(select(RoleAssignment, User).join(User, User.id == RoleAssignment.user_id)
                      .where(RoleAssignment.hospital_id == h.id, RoleAssignment.revoked_at.is_(None))
                      .order_by(User.full_name))
    return [{"assignment_id": ra.id, "user_id": u.id, "full_name": u.full_name, "email": u.email, "role": ra.role,
             "status": u.status, "mfa_enabled": u.mfa_enabled, "granted_at": ra.created_at} for ra, u in rows]


def invite_staff(db: Session, principal: Principal, h: Hospital, data: schemas.StaffInvite,
                 base_url: str) -> tuple[Any, str]:
    from ..identity import service as identity

    user, token = identity.create_staff_user(db, actor=principal, email=str(data.email), full_name=data.full_name,
                                             role=Role(data.role), hospital_id=h.id)
    url = identity.send_invite(user, token, base_url)
    db.commit()
    return user, url


def remove_staff(db: Session, principal: Principal, h: Hospital, assignment_id: uuid.UUID) -> None:
    from ..identity import service as identity
    from ..identity.models import RoleAssignment

    ra = db.get(RoleAssignment, assignment_id)
    if ra is None or ra.hospital_id != h.id:
        raise NotFound("Staff member not found")
    if ra.user_id == principal.user_id:
        raise Conflict("You cannot remove your own access", code="SELF_REMOVAL")
    if ra.role == Role.HOSPITAL_ADMIN.value:
        admins = db.execute(select(func.count()).select_from(RoleAssignment).where(
            RoleAssignment.hospital_id == h.id, RoleAssignment.role == Role.HOSPITAL_ADMIN.value,
            RoleAssignment.revoked_at.is_(None))).scalar_one()
        if admins <= 1:
            raise Conflict("A hospital must keep at least one administrator", code="LAST_ADMIN")
    identity.revoke_role(db, principal, assignment_id)
    db.commit()


def invite_url_for_response(url: str | None) -> str | None:
    """Invitation links are only echoed back in development; elsewhere they go by email only."""
    return url if get_settings().env in ("development", "test") else None
