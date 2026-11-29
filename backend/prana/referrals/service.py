"""Referral / confirmation workflow.

SUBMITTED → ACKNOWLEDGED → CONFIRMED | DECLINED; SUBMITTED/ACKNOWLEDGED → EXPIRED | CANCELLED.
A referral NEVER reserves a bed. CONFIRMED means a hospital user has said they can receive the patient;
any bed allocation is the hospital's own decision, reflected separately in its resource reports.
"""

from __future__ import annotations

import secrets
import uuid
from datetime import timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..audit import service as audit
from ..core.config import get_settings
from ..core.errors import Conflict, NotFound, ValidationFailed
from ..core.events import emit
from ..core.metrics import REFERRAL_TRANSITIONS
from ..core.rbac import Perm, Principal, Role
from ..core.security import utcnow
from ..hospitals.models import Hospital, Specialty
from ..identity.models import RoleAssignment, User
from ..notifications.service import notify
from ..patients import service as patients
from ..patients.models import PatientProfile
from ..resources import service as resources
from ..resources.models import ResourceInventory, ResourceType
from ..triage import service as triage
from ..triage.models import SymptomAssessment
from .models import TERMINAL_STATUSES, ReferralEvent, ReferralRequest

URGENCY_ORDER = {"ROUTINE": 0, "URGENT": 1, "EMERGENCY": 2}
SYSTEM = Principal(user_id=None, kind="SYSTEM", display_name="system")

MAX_OPEN_PER_PATIENT = 5
DECLINE_REASONS = ("NO_BED", "NO_SPECIALIST", "NO_EQUIPMENT", "NOT_APPROPRIATE", "REFER_ELSEWHERE", "OTHER")
_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _reference() -> str:
    return "PR-" + "".join(secrets.choice(_ALPHABET) for _ in range(6))


def _event(db: Session, r: ReferralRequest, from_status: str | None, to_status: str, actor: str,
           note: str | None = None, kind: str = "STATUS") -> None:
    if kind == "STATUS":
        REFERRAL_TRANSITIONS.labels(to_status).inc()
    db.add(ReferralEvent(referral_id=r.id, from_status=from_status, to_status=to_status, actor=actor, note=note,
                         kind=kind))


def _publish(db: Session, r: ReferralRequest, h: Hospital) -> None:
    emit(db, "referral.updated", {"referral_id": str(r.id), "reference": r.reference, "status": r.status,
                                  "hospital_id": str(h.id)},
         hospital_id=h.id, district_id=h.district_id, user_id=r.patient_user_id)


def _sms_allowed(db: Session, user_id: uuid.UUID) -> str | None:
    consents = {c.purpose for c in patients.active_consents(db, user_id)}
    if "SMS_NOTIFICATIONS" not in consents:
        return None
    return db.get(User, user_id).phone


def _by_client_id(db: Session, principal: Principal, client_id: str | None) -> ReferralRequest | None:
    if not client_id:
        return None
    return db.execute(select(ReferralRequest).where(ReferralRequest.patient_user_id == principal.user_id,
                                                    ReferralRequest.client_request_id == client_id)
                      ).scalar_one_or_none()


def submit(db: Session, principal: Principal, data: dict[str, Any]) -> ReferralRequest:
    return submit_tracked(db, principal, data)[0]


def submit_tracked(db: Session, principal: Principal, data: dict[str, Any]) -> tuple[ReferralRequest, bool]:
    """Idempotent on (patient, client_request_id): a retried submission returns the original request.
    Returns (request, created) so callers can run once-only side effects (e.g. telling the family)."""
    client_id = (data.get("client_request_id") or "").strip() or None
    existing = _by_client_id(db, principal, client_id)
    if existing is not None:
        return existing, False
    try:
        return _submit(db, principal, data, client_id), True
    except IntegrityError:
        db.rollback()  # a concurrent retry won the unique index; return its row
        existing = _by_client_id(db, principal, client_id)
        if existing is None:
            raise
        return existing, False


def _submit(db: Session, principal: Principal, data: dict[str, Any], client_id: str | None) -> ReferralRequest:
    s = get_settings()
    h = db.get(Hospital, data["hospital_id"])
    if h is None or h.verification_status != "VERIFIED" or not h.is_active:
        raise NotFound("Hospital not found")
    if data.get("specialty_code") and db.get(Specialty, data["specialty_code"]) is None:
        raise ValidationFailed("Unknown specialty", code="SPECIALTY_UNKNOWN")
    if not data.get("share_consent"):
        raise ValidationFailed("You must agree to share your details with the hospital to send a request",
                               code="CONSENT_REQUIRED")
    open_q = select(ReferralRequest).where(ReferralRequest.patient_user_id == principal.user_id,
                                           ReferralRequest.status.in_(("SUBMITTED", "ACKNOWLEDGED")))
    open_rows = db.execute(open_q).scalars().all()
    if any(r.hospital_id == h.id for r in open_rows):
        raise Conflict("You already have an open request with this hospital", code="REFERRAL_OPEN_EXISTS")
    if len(open_rows) >= MAX_OPEN_PER_PATIENT:
        raise Conflict("You have too many open requests. Cancel one first.", code="REFERRAL_LIMIT")
    assessment: SymptomAssessment | None = None
    if data.get("assessment_id"):
        assessment = triage.get_own(db, principal, data["assessment_id"])
    user = db.get(User, principal.user_id)
    if not (data.get("contact_phone") or user.phone):
        raise ValidationFailed("Enter a phone number the hospital can call", code="CONTACT_PHONE_REQUIRED")
    consent = patients.grant(db, principal, "SHARE_WITH_HOSPITAL", recipient_hospital_id=h.id, commit=False)
    urgency = data.get("urgency") or "ROUTINE"
    if assessment is not None and URGENCY_ORDER[assessment.urgency] > URGENCY_ORDER[urgency]:
        urgency = assessment.urgency  # a request is never less urgent than the safety rules found
    minutes = 30 if urgency == "EMERGENCY" else s.referral_expiry_minutes
    r = ReferralRequest(
        reference=_reference(), patient_user_id=principal.user_id, hospital_id=h.id,
        specialty_code=data.get("specialty_code"), required_resources=data.get("required_resources") or [],
        required_services=data.get("required_services") or [], urgency=urgency,
        patient_note=(data.get("patient_note") or "").strip() or None,
        contact_phone=data.get("contact_phone") or user.phone, consent_id=consent.id, status="SUBMITTED",
        expires_at=utcnow() + timedelta(minutes=minutes), assessment_id=assessment.id if assessment else None,
        client_request_id=client_id, bed_hold_requested=bool(data.get("bed_hold_requested")))
    db.add(r)
    db.flush()
    _event(db, r, None, "SUBMITTED", principal.actor_label)
    audit.record(db, action="referral.submitted", entity_type="referral", entity_id=r.id, principal=principal,
                 hospital_id=h.id, after={"reference": r.reference, "urgency": urgency})
    for (uid,) in db.execute(select(RoleAssignment.user_id).where(
            RoleAssignment.hospital_id == h.id, RoleAssignment.revoked_at.is_(None),
            RoleAssignment.role.in_((Role.HOSPITAL_ADMIN.value, Role.HOSPITAL_STAFF.value)))).all():
        notify(db, uid, kind="referral.received", title=f"New {urgency.lower()} request {r.reference}",
               body="A patient has asked whether your hospital can receive them"
                    + (" and asked for a bed to be held" if r.bed_hold_requested else "") + ". Please respond.",
               data={"referral_id": str(r.id), "hospital_id": str(h.id)})
    _publish(db, r, h)
    db.commit()
    return r


def get_for(db: Session, principal: Principal, referral_id: uuid.UUID) -> ReferralRequest:
    r = db.get(ReferralRequest, referral_id)
    if r is None:
        raise NotFound("Request not found")
    if r.patient_user_id == principal.user_id or principal.can_on_hospital(Perm.REFERRALS_RESPOND, r.hospital_id):
        return r
    raise NotFound("Request not found")


def _expire_if_due(db: Session, r: ReferralRequest) -> bool:
    if r.status in ("SUBMITTED", "ACKNOWLEDGED") and r.expires_at <= utcnow():
        h = db.get(Hospital, r.hospital_id)
        prev, r.status = r.status, "EXPIRED"
        _event(db, r, prev, "EXPIRED", "system", "No response before the request expired")
        notify(db, r.patient_user_id, kind="referral.expired", title=f"Request {r.reference} expired",
               body=f"{h.name} did not respond in time. Please call the hospital directly or choose another.",
               data={"referral_id": str(r.id)}, sms_to=_sms_allowed(db, r.patient_user_id))
        _publish(db, r, h)
        return True
    return False


def acknowledge(db: Session, principal: Principal, h: Hospital, referral_id: uuid.UUID) -> ReferralRequest:
    r = _for_hospital(db, h, referral_id)
    if _expire_if_due(db, r):
        db.commit()
        raise Conflict("This request has expired", code="REFERRAL_EXPIRED")
    if r.status != "SUBMITTED":
        raise Conflict(f"Request is already {r.status.lower()}", code="REFERRAL_STATE")
    r.status, r.acknowledged_at = "ACKNOWLEDGED", utcnow()
    _event(db, r, "SUBMITTED", "ACKNOWLEDGED", principal.actor_label)
    notify(db, r.patient_user_id, kind="referral.acknowledged", title=f"{h.name} is reviewing your request",
           body=f"Request {r.reference} was seen by the hospital. You will be told when they respond.",
           data={"referral_id": str(r.id)})
    _publish(db, r, h)
    db.commit()
    return r


def respond(db: Session, principal: Principal, h: Hospital, referral_id: uuid.UUID, *, decision: str,
            note: str | None, decline_reason: str | None, hold_resource_code: str | None = None) -> ReferralRequest:
    r = _for_hospital(db, h, referral_id)
    if _expire_if_due(db, r):
        db.commit()
        raise Conflict("This request has expired", code="REFERRAL_EXPIRED")
    if r.status not in ("SUBMITTED", "ACKNOWLEDGED"):
        raise Conflict(f"Request is already {r.status.lower()}", code="REFERRAL_STATE")
    if decision == "DECLINED" and decline_reason not in DECLINE_REASONS:
        raise ValidationFailed("Choose a reason for declining", code="DECLINE_REASON_REQUIRED",
                               details={"allowed": DECLINE_REASONS})
    prev = r.status
    r.status, r.responded_at, r.responded_by = decision, utcnow(), principal.user_id
    r.acknowledged_at = r.acknowledged_at or r.responded_at
    r.hospital_note = (note or "").strip() or None
    r.decline_reason = decline_reason if decision == "DECLINED" else None
    _event(db, r, prev, decision, principal.actor_label, note)
    if decision == "CONFIRMED" and hold_resource_code:
        _place_hold(db, principal, h, r, hold_resource_code)
    audit.record(db, action=f"referral.{decision.lower()}", entity_type="referral", entity_id=r.id,
                 principal=principal, hospital_id=h.id, before={"status": prev},
                 after={"status": decision, "decline_reason": r.decline_reason,
                        "held_resource_code": r.held_resource_code})
    if decision == "CONFIRMED":
        title = f"{h.name} can receive you"
        held = (f" The hospital is holding a {_rname(db, r.held_resource_code).lower()} for you until "
                f"{_ist(r.bed_hold_expires_at)}." if r.held_resource_code else
                " This is not a bed booking; the hospital will assess you on arrival.")
        body = (f"Request {r.reference} confirmed. Go to {h.name}"
                + (f" or call {h.emergency_phone or h.phone}" if (h.emergency_phone or h.phone) else "")
                + "." + held)
    else:
        title = f"{h.name} cannot take your request"
        body = (f"Request {r.reference} was declined ({decline_reason.replace('_', ' ').lower()}). "
                "Please choose another hospital or call 108 in an emergency.")
    notify(db, r.patient_user_id, kind=f"referral.{decision.lower()}", title=title, body=body,
           data={"referral_id": str(r.id)}, sms_to=_sms_allowed(db, r.patient_user_id))
    _publish(db, r, h)
    db.commit()
    return r


def cancel(db: Session, principal: Principal, referral_id: uuid.UUID) -> ReferralRequest:
    r = db.get(ReferralRequest, referral_id)
    if r is None or r.patient_user_id != principal.user_id:
        raise NotFound("Request not found")
    if r.status in TERMINAL_STATUSES:
        raise Conflict(f"Request is already {r.status.lower()}", code="REFERRAL_STATE")
    prev, r.status = r.status, "CANCELLED"
    _event(db, r, prev, "CANCELLED", principal.actor_label)
    _publish(db, r, db.get(Hospital, r.hospital_id))
    db.commit()
    return r


def cancel_open_for_consent(db: Session, principal: Principal, consent_id: uuid.UUID) -> None:
    for r in db.execute(select(ReferralRequest).where(ReferralRequest.consent_id == consent_id,
                                                      ReferralRequest.status.in_(("SUBMITTED", "ACKNOWLEDGED")))
                        ).scalars():
        prev, r.status = r.status, "CANCELLED"
        _event(db, r, prev, "CANCELLED", principal.actor_label, "Consent to share withdrawn")
        _publish(db, r, db.get(Hospital, r.hospital_id))


def _rname(db: Session, code: str | None) -> str:
    rt = db.get(ResourceType, code) if code else None
    return rt.name if rt else (code or "bed")


def _ist(dt) -> str:
    from zoneinfo import ZoneInfo

    return dt.astimezone(ZoneInfo("Asia/Kolkata")).strftime("%H:%M IST") if dt else ""


def _inventory_for_update(db: Session, h: Hospital, code: str) -> ResourceInventory | None:
    return db.execute(select(ResourceInventory).where(ResourceInventory.hospital_id == h.id,
                                                      ResourceInventory.resource_code == code)
                      .with_for_update().execution_options(populate_existing=True)).scalar_one_or_none()


def _set_reserved(db: Session, principal: Principal, h: Hospital, inv: ResourceInventory, reserved: int,
                  note: str, source: str) -> None:
    resources.apply_update(db, principal, h, resources.CanonicalUpdate(
        resource_code=inv.resource_code, total_capacity=inv.total_capacity, occupied=inv.occupied,
        reserved=reserved, out_of_service=inv.out_of_service, notes=note), source=source, commit=False)


def bed_options(db: Session, h: Hospital) -> list[dict[str, Any]]:
    """Bed types this hospital tracks, with what is reported available right now (for the confirm dialog)."""
    rows = db.execute(select(ResourceInventory, ResourceType)
                      .join(ResourceType, ResourceType.code == ResourceInventory.resource_code)
                      .where(ResourceInventory.hospital_id == h.id, ResourceType.category == "BED")
                      .order_by(ResourceType.sort_order)).all()
    return [{"code": rt.code, "name": rt.name, "available": inv.available or 0, "reserved": inv.reserved,
             "reported_at": inv.reported_at} for inv, rt in rows]


def _place_hold(db: Session, principal: Principal, h: Hospital, r: ReferralRequest, code: str) -> None:
    rt = db.get(ResourceType, code)
    if rt is None or rt.category != "BED":
        raise ValidationFailed("Choose a bed type to hold", code="HOLD_RESOURCE_INVALID")
    inv = _inventory_for_update(db, h, code)
    if inv is None:
        raise ValidationFailed(f"{rt.name} is not tracked at this hospital", code="HOLD_RESOURCE_NOT_TRACKED")
    if (inv.available or 0) < 1:
        raise Conflict(f"No {rt.name.lower()} is reported available. Update bed counts first, or confirm without "
                       "holding a bed.", code="NO_BED_AVAILABLE", details={"resource_code": code})
    _set_reserved(db, principal, h, inv, inv.reserved + 1, f"Held for patient request {r.reference}", "PORTAL")
    now = utcnow()
    r.held_resource_code, r.bed_held_at = code, now
    r.bed_hold_expires_at = now + timedelta(minutes=get_settings().bed_hold_minutes)
    _event(db, r, r.status, r.status, principal.actor_label, f"{rt.name} held until {_ist(r.bed_hold_expires_at)}",
           kind="BED_HELD")


def release_hold(db: Session, principal: Principal, h: Hospital, r: ReferralRequest, reason: str,
                 *, commit: bool = True) -> ReferralRequest:
    """End a hold. ARRIVED: the patient arrived (the hospital records occupancy itself). RELEASED / NO_SHOW /
    EXPIRED: the bed returns to the available pool. Every reason removes the reservation the hold added."""
    if not r.held_resource_code or r.bed_hold_released_at is not None:
        raise Conflict("There is no active bed hold on this request", code="NO_ACTIVE_HOLD")
    inv = _inventory_for_update(db, h, r.held_resource_code)
    if inv is not None and inv.reserved > 0:
        source = "SYSTEM" if principal.kind == "SYSTEM" else "PORTAL"
        _set_reserved(db, principal, h, inv, inv.reserved - 1,
                      f"Bed hold for {r.reference} ended ({reason.lower().replace('_', ' ')})", source)
    r.bed_hold_released_at, r.bed_hold_release_reason = utcnow(), reason
    _event(db, r, r.status, r.status, principal.actor_label, f"Bed hold ended: {reason.lower().replace('_', ' ')}",
           kind="BED_RELEASED")
    audit.record(db, action="referral.bed_hold_released", entity_type="referral", entity_id=r.id,
                 principal=principal, hospital_id=h.id, after={"reason": reason, "resource": r.held_resource_code})
    if reason in ("EXPIRED", "RELEASED", "NO_SHOW"):
        notify(db, r.patient_user_id, kind="referral.hold_released", title=f"Bed hold for {r.reference} ended",
               body=f"{h.name} is no longer holding a bed for you. Call the hospital before travelling, "
                    "or call 108 in an emergency.", data={"referral_id": str(r.id)},
               sms_to=_sms_allowed(db, r.patient_user_id))
    _publish(db, r, h)
    if commit:
        db.commit()
    return r


def release_hold_for_hospital(db: Session, principal: Principal, h: Hospital, referral_id: uuid.UUID,
                              reason: str) -> ReferralRequest:
    return release_hold(db, principal, h, _for_hospital(db, h, referral_id), reason)


def expire_holds(db: Session) -> int:
    rows = db.execute(select(ReferralRequest).where(ReferralRequest.held_resource_code.is_not(None),
                                                    ReferralRequest.bed_hold_released_at.is_(None),
                                                    ReferralRequest.bed_hold_expires_at <= utcnow())
                      .with_for_update(skip_locked=True).limit(200)).scalars().all()
    for r in rows:
        release_hold(db, SYSTEM, db.get(Hospital, r.hospital_id), r, "EXPIRED", commit=False)
    db.commit()
    return len(rows)


ACTION_TEXT = {"CONTACTED": "contacted you", "INFO_REQUESTED": "needs more information"}


def hospital_action(db: Session, principal: Principal, h: Hospital, referral_id: uuid.UUID, *, kind: str,
                    note: str | None) -> ReferralRequest:
    """Record contact / a request for more information / an internal note, without changing the status."""
    r = _for_hospital(db, h, referral_id)
    note = (note or "").strip() or None
    if kind in ("INFO_REQUESTED", "NOTE") and not note:
        raise ValidationFailed("Write the note first", code="NOTE_REQUIRED")
    if kind in ("CONTACTED", "INFO_REQUESTED") and r.status in ("EXPIRED", "CANCELLED", "DECLINED"):
        raise Conflict(f"Request is already {r.status.lower()}", code="REFERRAL_STATE")
    _event(db, r, r.status, r.status, principal.actor_label, note, kind=kind)
    audit.record(db, action=f"referral.{kind.lower()}", entity_type="referral", entity_id=r.id,
                 principal=principal, hospital_id=h.id)
    if kind in ACTION_TEXT:
        notify(db, r.patient_user_id, kind=f"referral.{kind.lower()}", title=f"{h.name} {ACTION_TEXT[kind]}",
               body=(note or f"About request {r.reference}.") + " You can call the hospital to reply.",
               data={"referral_id": str(r.id)}, sms_to=_sms_allowed(db, r.patient_user_id))
    _publish(db, r, h)
    db.commit()
    return r


def expire_overdue(db: Session) -> int:
    rows = db.execute(select(ReferralRequest).where(ReferralRequest.status.in_(("SUBMITTED", "ACKNOWLEDGED")),
                                                    ReferralRequest.expires_at <= utcnow())
                      .with_for_update(skip_locked=True).limit(200)).scalars().all()
    n = sum(1 for r in rows if _expire_if_due(db, r))
    db.commit()
    return n


def _for_hospital(db: Session, h: Hospital, referral_id: uuid.UUID) -> ReferralRequest:
    r = db.execute(select(ReferralRequest).where(ReferralRequest.id == referral_id).with_for_update()
                   ).scalar_one_or_none()
    if r is None or r.hospital_id != h.id:
        raise NotFound("Request not found")
    return r


def serialise(db: Session, r: ReferralRequest, *, for_hospital: bool) -> dict[str, Any]:
    h = db.get(Hospital, r.hospital_id)
    events = db.execute(select(ReferralEvent).where(ReferralEvent.referral_id == r.id)
                        .order_by(ReferralEvent.occurred_at)).scalars()
    out = {"id": r.id, "reference": r.reference, "status": r.status, "urgency": r.urgency,
           "hospital": {"id": h.id, "name": h.name, "phone": h.phone, "emergency_phone": h.emergency_phone},
           "specialty_code": r.specialty_code, "required_resources": r.required_resources,
           "required_services": r.required_services, "patient_note": r.patient_note,
           "hospital_note": r.hospital_note, "decline_reason": r.decline_reason, "created_at": r.created_at,
           "acknowledged_at": r.acknowledged_at, "responded_at": r.responded_at, "expires_at": r.expires_at,
           "bed_hold": {"requested": r.bed_hold_requested, "resource_code": r.held_resource_code,
                        "resource_name": _rname(db, r.held_resource_code) if r.held_resource_code else None,
                        "held_at": r.bed_held_at, "expires_at": r.bed_hold_expires_at,
                        "released_at": r.bed_hold_released_at, "release_reason": r.bed_hold_release_reason,
                        "active": bool(r.held_resource_code and not r.bed_hold_released_at)},
           "is_bed_reserved": bool(r.held_resource_code and not r.bed_hold_released_at),
           "assessment": None,
           # Internal hospital notes are never shown to the patient.
           "timeline": [{"from": e.from_status, "to": e.to_status, "at": e.occurred_at, "note": e.note,
                         "kind": e.kind} for e in events if for_hospital or e.kind != "NOTE"]}
    if r.assessment_id:
        a = db.get(SymptomAssessment, r.assessment_id)
        out["assessment"] = triage.serialise(a) if a else None
    if for_hospital:
        p = db.get(PatientProfile, r.patient_user_id)
        u = db.get(User, r.patient_user_id)
        out["patient"] = {"full_name": p.full_name if p else None, "contact_phone": r.contact_phone,
                          "phone_verified": bool(u and u.phone_verified_at and u.phone == r.contact_phone),
                          "year_of_birth": p.year_of_birth if p else None,
                          "approx_age": (utcnow().year - p.year_of_birth) if p and p.year_of_birth else None,
                          "gender": p.gender if p else None}
    return out


def list_for_hospital(db: Session, h: Hospital, status: str | None, limit: int, offset: int):
    stmt = select(ReferralRequest).where(ReferralRequest.hospital_id == h.id)
    if status:
        stmt = stmt.where(ReferralRequest.status == status)
    total = db.execute(select(func.count()).select_from(stmt.subquery())).scalar_one()
    rows = db.execute(stmt.order_by(ReferralRequest.created_at.desc()).limit(limit).offset(offset)).scalars().all()
    for r in rows:
        _expire_if_due(db, r)
    db.commit()
    return rows, total
