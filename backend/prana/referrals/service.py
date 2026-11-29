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
from .models import TERMINAL_STATUSES, ReferralEvent, ReferralRequest

MAX_OPEN_PER_PATIENT = 5
DECLINE_REASONS = ("NO_BED", "NO_SPECIALIST", "NO_EQUIPMENT", "NOT_APPROPRIATE", "REFER_ELSEWHERE", "OTHER")
_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _reference() -> str:
    return "PR-" + "".join(secrets.choice(_ALPHABET) for _ in range(6))


def _event(db: Session, r: ReferralRequest, from_status: str | None, to_status: str, actor: str,
           note: str | None = None) -> None:
    REFERRAL_TRANSITIONS.labels(to_status).inc()
    db.add(ReferralEvent(referral_id=r.id, from_status=from_status, to_status=to_status, actor=actor, note=note))


def _publish(db: Session, r: ReferralRequest, h: Hospital) -> None:
    emit(db, "referral.updated", {"referral_id": str(r.id), "reference": r.reference, "status": r.status,
                                  "hospital_id": str(h.id)},
         hospital_id=h.id, district_id=h.district_id, user_id=r.patient_user_id)


def _sms_allowed(db: Session, user_id: uuid.UUID) -> str | None:
    consents = {c.purpose for c in patients.active_consents(db, user_id)}
    if "SMS_NOTIFICATIONS" not in consents:
        return None
    return db.get(User, user_id).phone


def submit(db: Session, principal: Principal, data: dict[str, Any]) -> ReferralRequest:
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
    user = db.get(User, principal.user_id)
    consent = patients.grant(db, principal, "SHARE_WITH_HOSPITAL", recipient_hospital_id=h.id, commit=False)
    urgency = data.get("urgency") or "ROUTINE"
    minutes = 30 if urgency == "EMERGENCY" else s.referral_expiry_minutes
    r = ReferralRequest(
        reference=_reference(), patient_user_id=principal.user_id, hospital_id=h.id,
        specialty_code=data.get("specialty_code"), required_resources=data.get("required_resources") or [],
        required_services=data.get("required_services") or [], urgency=urgency,
        patient_note=(data.get("patient_note") or "").strip() or None,
        contact_phone=data.get("contact_phone") or user.phone, consent_id=consent.id, status="SUBMITTED",
        expires_at=utcnow() + timedelta(minutes=minutes))
    db.add(r)
    db.flush()
    _event(db, r, None, "SUBMITTED", principal.actor_label)
    audit.record(db, action="referral.submitted", entity_type="referral", entity_id=r.id, principal=principal,
                 hospital_id=h.id, after={"reference": r.reference, "urgency": urgency})
    for (uid,) in db.execute(select(RoleAssignment.user_id).where(
            RoleAssignment.hospital_id == h.id, RoleAssignment.revoked_at.is_(None),
            RoleAssignment.role.in_((Role.HOSPITAL_ADMIN.value, Role.HOSPITAL_STAFF.value)))).all():
        notify(db, uid, kind="referral.received", title=f"New {urgency.lower()} request {r.reference}",
               body="A patient has asked whether your hospital can receive them. Please respond.",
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
            note: str | None, decline_reason: str | None) -> ReferralRequest:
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
    audit.record(db, action=f"referral.{decision.lower()}", entity_type="referral", entity_id=r.id,
                 principal=principal, hospital_id=h.id, before={"status": prev},
                 after={"status": decision, "decline_reason": r.decline_reason})
    if decision == "CONFIRMED":
        title = f"{h.name} can receive you"
        body = (f"Request {r.reference} confirmed. Go to {h.name}"
                + (f" or call {h.emergency_phone or h.phone}" if (h.emergency_phone or h.phone) else "")
                + ". This is not a bed booking; the hospital will assess you on arrival.")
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
           "is_bed_reserved": False,
           "timeline": [{"from": e.from_status, "to": e.to_status, "at": e.occurred_at, "note": e.note}
                        for e in events]}
    if for_hospital:
        p = db.get(PatientProfile, r.patient_user_id)
        out["patient"] = {"full_name": p.full_name if p else None, "contact_phone": r.contact_phone,
                          "year_of_birth": p.year_of_birth if p else None, "gender": p.gender if p else None}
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
