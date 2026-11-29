"""OPD appointments and family contacts (the platform versions of the old clinic booking and family circle).

Appointment lifecycle: REQUESTED → CONFIRMED (hospital assigns token and optional time) | DECLINED;
CONFIRMED → CHECKED_IN → COMPLETED, CONFIRMED → NO_SHOW; the patient may cancel REQUESTED or CONFIRMED.
Nothing is booked until the hospital confirms.
"""

from __future__ import annotations

import secrets
import uuid
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..audit import service as audit
from ..core.errors import Conflict, NotFound, ValidationFailed
from ..core.rbac import Principal
from ..core.security import utcnow
from ..hospitals.models import Department, Hospital
from ..identity.models import User
from ..notifications.providers import DeliveryError, sms_provider
from ..notifications.service import notify
from ..patients import service as patients
from ..patients.models import PatientProfile
from .models import OPEN_STATUSES, Appointment, FamilyContact

IST = ZoneInfo("Asia/Kolkata")
MAX_DAYS_AHEAD = 30
MAX_OPEN_PER_PATIENT = 5
MAX_FAMILY_CONTACTS = 3
_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
SESSION_LABEL = {"MORNING": "morning", "AFTERNOON": "afternoon"}
TRANSITIONS = {"CONFIRMED": {"CHECKED_IN", "NO_SHOW"}, "CHECKED_IN": {"COMPLETED"}}


def today_ist() -> date:
    return datetime.now(IST).date()


def _reference() -> str:
    return "AP-" + "".join(secrets.choice(_ALPHABET) for _ in range(6))


# ------------------------------------------------------------------ patient side
def request(db: Session, principal: Principal, data: dict[str, Any]) -> Appointment:
    client_id = (data.get("client_request_id") or "").strip() or None
    if client_id:
        existing = db.execute(select(Appointment).where(Appointment.patient_user_id == principal.user_id,
                                                        Appointment.client_request_id == client_id)
                              ).scalar_one_or_none()
        if existing is not None:
            return existing
    try:
        return _request(db, principal, data, client_id)
    except IntegrityError:
        db.rollback()
        existing = db.execute(select(Appointment).where(Appointment.patient_user_id == principal.user_id,
                                                        Appointment.client_request_id == client_id)
                              ).scalar_one_or_none()
        if existing is None:
            raise
        return existing


def _request(db: Session, principal: Principal, data: dict[str, Any], client_id: str | None) -> Appointment:
    h = db.get(Hospital, data["hospital_id"])
    if h is None or h.verification_status != "VERIFIED" or not h.is_active:
        raise NotFound("Hospital not found")
    dept = None
    if data.get("department_id"):
        dept = db.get(Department, data["department_id"])
        if dept is None or dept.hospital_id != h.id or not dept.is_active:
            raise ValidationFailed("Choose a department of this hospital", code="DEPARTMENT_INVALID")
    visit = data["visit_date"]
    today = today_ist()
    if visit < today or visit > today + timedelta(days=MAX_DAYS_AHEAD):
        raise ValidationFailed(f"Choose a date from today up to {MAX_DAYS_AHEAD} days ahead", code="DATE_OUT_OF_RANGE")
    if not data.get("share_consent"):
        raise ValidationFailed("You must agree to share your details with the hospital", code="CONSENT_REQUIRED")
    user = db.get(User, principal.user_id)
    phone = data.get("contact_phone") or user.phone
    if not phone:
        raise ValidationFailed("Enter a phone number the hospital can call", code="CONTACT_PHONE_REQUIRED")
    open_rows = db.execute(select(Appointment).where(Appointment.patient_user_id == principal.user_id,
                                                     Appointment.status.in_(OPEN_STATUSES),
                                                     Appointment.visit_date >= today)).scalars().all()
    if any(a.hospital_id == h.id and a.visit_date == visit for a in open_rows):
        raise Conflict("You already have a visit at this hospital on that day", code="APPOINTMENT_EXISTS")
    if len(open_rows) >= MAX_OPEN_PER_PATIENT:
        raise Conflict("You have too many upcoming visits. Cancel one first.", code="APPOINTMENT_LIMIT")
    consent = patients.grant(db, principal, "SHARE_WITH_HOSPITAL", recipient_hospital_id=h.id, commit=False)
    a = Appointment(reference=_reference(), patient_user_id=principal.user_id, hospital_id=h.id,
                    department_id=dept.id if dept else None, visit_date=visit, session=data["session"],
                    reason=(data.get("reason") or "").strip() or None, contact_phone=phone, consent_id=consent.id,
                    client_request_id=client_id, status="REQUESTED")
    db.add(a)
    db.flush()
    audit.record(db, action="appointment.requested", entity_type="appointment", entity_id=a.id, principal=principal,
                 hospital_id=h.id, after={"reference": a.reference, "visit_date": visit.isoformat()})
    from ..identity.models import RoleAssignment

    for (uid,) in db.execute(select(RoleAssignment.user_id).where(
            RoleAssignment.hospital_id == h.id, RoleAssignment.revoked_at.is_(None),
            RoleAssignment.role.in_(("HOSPITAL_ADMIN", "HOSPITAL_STAFF")))).all():
        notify(db, uid, kind="appointment.requested", title=f"New OPD visit request {a.reference}",
               body=f"For {visit.strftime('%d %b')} ({SESSION_LABEL[a.session]}). Please confirm or decline.",
               data={"appointment_id": str(a.id), "hospital_id": str(h.id)})
    db.commit()
    return a


def cancel(db: Session, principal: Principal, appointment_id: uuid.UUID) -> Appointment:
    a = db.get(Appointment, appointment_id)
    if a is None or a.patient_user_id != principal.user_id:
        raise NotFound("Visit not found")
    if a.status not in ("REQUESTED", "CONFIRMED"):
        raise Conflict(f"This visit is already {a.status.lower().replace('_', ' ')}", code="APPOINTMENT_STATE")
    prev, a.status = a.status, "CANCELLED"
    audit.record(db, action="appointment.cancelled", entity_type="appointment", entity_id=a.id, principal=principal,
                 hospital_id=a.hospital_id, before={"status": prev})
    db.commit()
    return a


def mine(db: Session, principal: Principal) -> list[Appointment]:
    return list(db.execute(select(Appointment).where(Appointment.patient_user_id == principal.user_id)
                           .order_by(Appointment.visit_date.desc(), Appointment.created_at.desc()).limit(50)
                           ).scalars())


# ------------------------------------------------------------------ hospital side
def for_hospital(db: Session, h: Hospital, day: date | None, status: str | None) -> list[Appointment]:
    stmt = select(Appointment).where(Appointment.hospital_id == h.id)
    if day:
        stmt = stmt.where(Appointment.visit_date == day)
    if status:
        stmt = stmt.where(Appointment.status == status)
    return list(db.execute(stmt.order_by(Appointment.visit_date, Appointment.session.desc(),
                                         Appointment.token_number.nulls_last(), Appointment.created_at)
                           .limit(300)).scalars())


def _owned(db: Session, h: Hospital, appointment_id: uuid.UUID) -> Appointment:
    a = db.execute(select(Appointment).where(Appointment.id == appointment_id).with_for_update()).scalar_one_or_none()
    if a is None or a.hospital_id != h.id:
        raise NotFound("Visit not found")
    return a


def respond(db: Session, principal: Principal, h: Hospital, appointment_id: uuid.UUID, *, decision: str,
            time: str | None, note: str | None) -> Appointment:
    a = _owned(db, h, appointment_id)
    if a.status != "REQUESTED":
        raise Conflict(f"This visit is already {a.status.lower()}", code="APPOINTMENT_STATE")
    note = (note or "").strip() or None
    if decision == "DECLINED" and not note:
        raise ValidationFailed("Tell the patient why, or suggest another day", code="NOTE_REQUIRED")
    if decision == "CONFIRMED":
        # Serialise token allocation per hospital, day and department.
        db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"),
                   {"k": f"opd:{h.id}:{a.visit_date}:{a.department_id or ''}"})
        last = db.execute(select(func.max(Appointment.token_number)).where(
            Appointment.hospital_id == h.id, Appointment.visit_date == a.visit_date,
            (Appointment.department_id == a.department_id) if a.department_id else Appointment.department_id.is_(None))
        ).scalar_one()
        a.token_number = (last or 0) + 1
        a.scheduled_time = time
    a.status, a.hospital_note, a.responded_by, a.responded_at = decision, note, principal.user_id, utcnow()
    audit.record(db, action=f"appointment.{decision.lower()}", entity_type="appointment", entity_id=a.id,
                 principal=principal, hospital_id=h.id, after={"token": a.token_number, "time": a.scheduled_time})
    when = f"{a.visit_date.strftime('%d %b')}, {SESSION_LABEL[a.session]}"
    if decision == "CONFIRMED":
        notify(db, a.patient_user_id, kind="appointment.confirmed", title=f"{h.name} confirmed your visit",
               body=f"Token {a.token_number} for {when}" + (f" at about {time}" if time else "")
               + f". Show reference {a.reference} at the OPD desk." + (f" {note}" if note else ""),
               data={"appointment_id": str(a.id)})
    else:
        notify(db, a.patient_user_id, kind="appointment.declined", title=f"{h.name} could not confirm your visit",
               body=f"Visit {a.reference} for {when}: {note}", data={"appointment_id": str(a.id)})
    db.commit()
    return a


def set_status(db: Session, principal: Principal, h: Hospital, appointment_id: uuid.UUID, to: str) -> Appointment:
    a = _owned(db, h, appointment_id)
    if to not in TRANSITIONS.get(a.status, set()):
        raise Conflict(f"Cannot move a {a.status.lower()} visit to {to.lower()}", code="APPOINTMENT_STATE")
    prev, a.status = a.status, to
    audit.record(db, action="appointment.status", entity_type="appointment", entity_id=a.id, principal=principal,
                 hospital_id=h.id, before={"status": prev}, after={"status": to})
    db.commit()
    return a


def serialise(db: Session, a: Appointment, *, for_hospital: bool) -> dict[str, Any]:
    h = db.get(Hospital, a.hospital_id)
    dept = db.get(Department, a.department_id) if a.department_id else None
    out = {"id": a.id, "reference": a.reference, "status": a.status,
           "hospital": {"id": h.id, "name": h.name, "phone": h.phone},
           "department": {"id": dept.id, "name": dept.name} if dept else None,
           "visit_date": a.visit_date, "session": a.session, "reason": a.reason, "token_number": a.token_number,
           "scheduled_time": a.scheduled_time, "hospital_note": a.hospital_note, "created_at": a.created_at,
           "responded_at": a.responded_at}
    if for_hospital:
        p = db.get(PatientProfile, a.patient_user_id)
        u = db.get(User, a.patient_user_id)
        out["patient"] = {"full_name": p.full_name if p else None, "contact_phone": a.contact_phone,
                          "phone_verified": bool(u and u.phone_verified_at and u.phone == a.contact_phone),
                          "approx_age": (today_ist().year - p.year_of_birth) if p and p.year_of_birth else None,
                          "gender": p.gender if p else None}
    return out


# ------------------------------------------------------------------ family contacts
def family(db: Session, principal: Principal) -> list[FamilyContact]:
    return list(db.execute(select(FamilyContact).where(FamilyContact.patient_user_id == principal.user_id)
                           .order_by(FamilyContact.created_at)).scalars())


def add_family(db: Session, principal: Principal, *, name: str, phone: str, relation: str | None) -> FamilyContact:
    from ..identity.service import normalise_phone

    phone = normalise_phone(phone)
    user = db.get(User, principal.user_id)
    if user.phone == phone:
        raise ValidationFailed("Add someone else's number, not your own", code="FAMILY_SELF")
    if len(family(db, principal)) >= MAX_FAMILY_CONTACTS:
        raise Conflict(f"You can add up to {MAX_FAMILY_CONTACTS} family contacts", code="FAMILY_LIMIT")
    if db.execute(select(FamilyContact.id).where(FamilyContact.patient_user_id == principal.user_id,
                                                 FamilyContact.phone == phone)).first():
        raise Conflict("This number is already a family contact", code="FAMILY_EXISTS")
    c = FamilyContact(patient_user_id=principal.user_id, name=name.strip(), phone=phone,
                      relation=(relation or "").strip() or None)
    db.add(c)
    audit.record(db, action="family_contact.added", entity_type="family_contact", principal=principal,
                 after={"phone_last4": phone[-4:]})
    db.commit()
    return c


def remove_family(db: Session, principal: Principal, contact_id: uuid.UUID) -> None:
    c = db.get(FamilyContact, contact_id)
    if c is None or c.patient_user_id != principal.user_id:
        raise NotFound("Contact not found")
    db.delete(c)
    audit.record(db, action="family_contact.removed", entity_type="family_contact", entity_id=contact_id,
                 principal=principal)
    db.commit()


def notify_family(db: Session, principal: Principal, *, hospital: Hospital, reference: str, urgency: str
                  ) -> dict[str, Any]:
    """SMS each family contact that the patient asked a hospital for urgent/emergency care. Patient-initiated."""
    contacts = family(db, principal)
    profile = db.get(PatientProfile, principal.user_id)
    who = profile.full_name if profile else "Your family member"
    phone = hospital.emergency_phone or hospital.phone
    msg = (f"Prana AI: {who} has asked {hospital.name} for {urgency.lower()} care (ref {reference})."
           + (f" Hospital phone {phone}." if phone else "") + " In an emergency call 112 or 108.")[:300]
    sent, channel = 0, "sms"
    for c in contacts:
        try:
            if sms_provider().send(c.phone, msg) == "console":
                channel = "development_log"
            sent += 1
        except DeliveryError:
            pass
    audit.record(db, action="family_contact.notified", entity_type="referral", principal=principal,
                 hospital_id=hospital.id, meta={"reference": reference, "attempted": len(contacts), "sent": sent})
    return {"attempted": len(contacts), "sent": sent if channel == "sms" else 0, "delivery": channel}
