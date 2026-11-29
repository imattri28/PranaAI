"""Doctor registry, hospital assignments and duty shifts.

A shift is SCHEDULED when published and CONFIRMED only when hospital staff confirm it actually holds.
Patient-facing views always say which of the two they are showing.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import and_, select
from sqlalchemy.orm import Session

from ..audit import service as audit
from ..core.errors import Conflict, NotFound, ValidationFailed
from ..core.events import emit
from ..core.rbac import Principal
from ..core.security import utcnow
from ..hospitals.models import Department, Hospital, Specialty
from .models import Doctor, DoctorAssignment, DutyShift

AVAILABLE_KINDS = ("ON_DUTY", "ON_CALL", "EMERGENCY_COVER")
DOCTOR_FIELDS = ["full_name", "registration_number", "registration_council", "specialty_code", "qualification",
                 "verification_status"]


def _active_assignment(db: Session, hospital_id: uuid.UUID, doctor_id: uuid.UUID) -> DoctorAssignment:
    a = db.execute(select(DoctorAssignment).where(DoctorAssignment.hospital_id == hospital_id,
                                                  DoctorAssignment.doctor_id == doctor_id,
                                                  DoctorAssignment.is_active.is_(True))).scalar_one_or_none()
    if a is None:
        raise NotFound("Doctor not found at this hospital")
    return a


def _department(db: Session, hospital_id: uuid.UUID, department_id: uuid.UUID | None) -> None:
    if department_id is None:
        return
    d = db.get(Department, department_id)
    if d is None or d.hospital_id != hospital_id:
        raise ValidationFailed("Department does not belong to this hospital", code="DEPARTMENT_INVALID")


def add_doctor(db: Session, principal: Principal, h: Hospital, data: dict[str, Any], *, commit: bool = True
               ) -> tuple[Doctor, bool]:
    """Create a doctor, or link an existing one (same council + registration number). Returns (doctor, created)."""
    if db.get(Specialty, data["specialty_code"]) is None:
        raise ValidationFailed(f"Unknown specialty '{data['specialty_code']}'", code="SPECIALTY_UNKNOWN")
    _department(db, h.id, data.get("department_id"))
    reg = data["registration_number"].strip().upper()
    council = data.get("registration_council") or "J&K Medical Council"
    doc = db.execute(select(Doctor).where(Doctor.registration_council == council,
                                          Doctor.registration_number == reg)).scalar_one_or_none()
    created = doc is None
    if created:
        doc = Doctor(full_name=data["full_name"].strip(), registration_number=reg, registration_council=council,
                     specialty_code=data["specialty_code"], qualification=data.get("qualification"),
                     phone=data.get("phone"), email=data.get("email"), created_by_hospital_id=h.id,
                     is_synthetic=h.is_synthetic)
        db.add(doc)
        db.flush()
    existing = db.execute(select(DoctorAssignment).where(DoctorAssignment.doctor_id == doc.id,
                                                         DoctorAssignment.hospital_id == h.id,
                                                         DoctorAssignment.is_active.is_(True))).scalar_one_or_none()
    if existing is not None:
        if not created and commit:
            raise Conflict("This doctor is already listed at your hospital", code="DOCTOR_EXISTS",
                           details={"doctor_id": str(doc.id)})
        existing.department_id = data.get("department_id") or existing.department_id
        existing.designation = data.get("designation") or existing.designation
    else:
        db.add(DoctorAssignment(doctor_id=doc.id, hospital_id=h.id, department_id=data.get("department_id"),
                                designation=data.get("designation")))
    audit.record(db, action="doctor.created" if created else "doctor.linked", entity_type="doctor",
                 entity_id=doc.id, principal=principal, hospital_id=h.id, after=audit.snapshot(doc, DOCTOR_FIELDS))
    if commit:
        db.commit()
    return doc, created


def update_doctor(db: Session, principal: Principal, h: Hospital, doctor_id: uuid.UUID, data: dict[str, Any]
                  ) -> Doctor:
    assignment = _active_assignment(db, h.id, doctor_id)
    doc = db.get(Doctor, doctor_id)
    assert doc is not None
    before = audit.snapshot(doc, DOCTOR_FIELDS)
    # Only the originating hospital may change shared identity fields; others manage their own assignment.
    identity_fields = {"full_name", "specialty_code", "qualification", "phone", "email"}
    if identity_fields & data.keys() and doc.created_by_hospital_id != h.id:
        raise Conflict("Only the hospital that registered this doctor can change their profile",
                       code="DOCTOR_PROFILE_OWNED_ELSEWHERE")
    if "specialty_code" in data and db.get(Specialty, data["specialty_code"]) is None:
        raise ValidationFailed(f"Unknown specialty '{data['specialty_code']}'", code="SPECIALTY_UNKNOWN")
    for k in identity_fields & data.keys():
        setattr(doc, k, data[k])
    if "department_id" in data:
        _department(db, h.id, data["department_id"])
        assignment.department_id = data["department_id"]
    if "designation" in data:
        assignment.designation = data["designation"]
    if doc.verification_status == "VERIFIED" and before["full_name"] != doc.full_name:
        doc.verification_status = "PENDING"  # identity changed: needs re-verification
    audit.record(db, action="doctor.updated", entity_type="doctor", entity_id=doc.id, principal=principal,
                 hospital_id=h.id, before=before, after=audit.snapshot(doc, DOCTOR_FIELDS))
    db.commit()
    return doc


def remove_doctor(db: Session, principal: Principal, h: Hospital, doctor_id: uuid.UUID) -> None:
    a = _active_assignment(db, h.id, doctor_id)
    a.is_active, a.end_date = False, utcnow().date()
    for s in db.execute(select(DutyShift).where(DutyShift.hospital_id == h.id, DutyShift.doctor_id == doctor_id,
                                                DutyShift.starts_at > utcnow(),
                                                DutyShift.status != "CANCELLED")).scalars():
        s.status, s.confirmed_at, s.confirmed_by = "CANCELLED", None, None
    audit.record(db, action="doctor.unlinked", entity_type="doctor", entity_id=doctor_id, principal=principal,
                 hospital_id=h.id)
    db.commit()


def verify_doctor(db: Session, principal: Principal, doctor_id: uuid.UUID, status: str, notes: str | None) -> Doctor:
    doc = db.get(Doctor, doctor_id)
    if doc is None:
        raise NotFound("Doctor not found")
    before = {"verification_status": doc.verification_status}
    doc.verification_status = status
    audit.record(db, action="doctor.verification_changed", entity_type="doctor", entity_id=doc.id,
                 principal=principal, before=before, after={"verification_status": status}, meta={"notes": notes})
    db.commit()
    return doc


# ------------------------------------------------------------------ shifts
def _check_window(starts_at: datetime, ends_at: datetime) -> None:
    if starts_at.tzinfo is None or ends_at.tzinfo is None:
        raise ValidationFailed("Times must include a timezone offset", code="TIMESTAMP_NAIVE")
    if ends_at <= starts_at:
        raise ValidationFailed("Shift must end after it starts", code="SHIFT_WINDOW_INVALID")
    if ends_at - starts_at > timedelta(days=7):
        raise ValidationFailed("A shift may not exceed 7 days", code="SHIFT_TOO_LONG")


def _overlaps(db: Session, hospital_id: uuid.UUID, doctor_id: uuid.UUID, starts_at: datetime, ends_at: datetime,
              exclude: uuid.UUID | None = None) -> DutyShift | None:
    stmt = select(DutyShift).where(DutyShift.hospital_id == hospital_id, DutyShift.doctor_id == doctor_id,
                                   DutyShift.status != "CANCELLED",
                                   and_(DutyShift.starts_at < ends_at, DutyShift.ends_at > starts_at))
    if exclude:
        stmt = stmt.where(DutyShift.id != exclude)
    return db.execute(stmt.limit(1)).scalar_one_or_none()


def create_shift(db: Session, principal: Principal, h: Hospital, data: dict[str, Any], *, source: str = "PORTAL",
                 commit: bool = True) -> DutyShift:
    assignment = _active_assignment(db, h.id, data["doctor_id"])
    _check_window(data["starts_at"], data["ends_at"])
    clash = _overlaps(db, h.id, data["doctor_id"], data["starts_at"], data["ends_at"])
    if clash:
        raise Conflict("This doctor already has an overlapping shift", code="SHIFT_OVERLAP",
                       details={"shift_id": str(clash.id)})
    shift = DutyShift(hospital_id=h.id, doctor_id=data["doctor_id"],
                      department_id=data.get("department_id") or assignment.department_id, kind=data["kind"],
                      starts_at=data["starts_at"], ends_at=data["ends_at"], status="SCHEDULED", source=source,
                      notes=data.get("notes"))
    db.add(shift)
    db.flush()
    audit.record(db, action="shift.created", entity_type="duty_shift", entity_id=shift.id, principal=principal,
                 hospital_id=h.id, after=audit.snapshot(shift, ["doctor_id", "kind", "starts_at", "ends_at"]))
    emit(db, "schedule.updated", {"hospital_id": str(h.id), "doctor_id": str(shift.doctor_id)},
         hospital_id=h.id, district_id=h.district_id)
    if commit:
        db.commit()
    return shift


def _shift(db: Session, h: Hospital, shift_id: uuid.UUID) -> DutyShift:
    s = db.get(DutyShift, shift_id)
    if s is None or s.hospital_id != h.id:
        raise NotFound("Shift not found")
    return s


def confirm_shift(db: Session, principal: Principal, h: Hospital, shift_id: uuid.UUID) -> DutyShift:
    s = _shift(db, h, shift_id)
    if s.status == "CANCELLED":
        raise Conflict("A cancelled shift cannot be confirmed", code="SHIFT_CANCELLED")
    if s.ends_at <= utcnow():
        raise Conflict("This shift has already ended", code="SHIFT_ENDED")
    s.status, s.confirmed_by, s.confirmed_at = "CONFIRMED", principal.user_id, utcnow()
    audit.record(db, action="shift.confirmed", entity_type="duty_shift", entity_id=s.id, principal=principal,
                 hospital_id=h.id)
    emit(db, "schedule.updated", {"hospital_id": str(h.id), "doctor_id": str(s.doctor_id)},
         hospital_id=h.id, district_id=h.district_id)
    db.commit()
    return s


def cancel_shift(db: Session, principal: Principal, h: Hospital, shift_id: uuid.UUID, reason: str | None) -> DutyShift:
    s = _shift(db, h, shift_id)
    s.status, s.confirmed_by, s.confirmed_at = "CANCELLED", None, None
    s.notes = reason or s.notes
    audit.record(db, action="shift.cancelled", entity_type="duty_shift", entity_id=s.id, principal=principal,
                 hospital_id=h.id, meta={"reason": reason})
    emit(db, "schedule.updated", {"hospital_id": str(h.id), "doctor_id": str(s.doctor_id)},
         hospital_id=h.id, district_id=h.district_id)
    db.commit()
    return s


def list_shifts(db: Session, hospital_id: uuid.UUID, start: datetime, end: datetime) -> list[DutyShift]:
    return list(db.execute(select(DutyShift).where(DutyShift.hospital_id == hospital_id, DutyShift.starts_at < end,
                                                   DutyShift.ends_at > start)
                           .order_by(DutyShift.starts_at)).scalars())


def current_status(shifts: list[DutyShift], at: datetime) -> dict[str, Any]:
    """Derive a doctor's status at ``at`` from their shifts (most specific active shift wins)."""
    active = [s for s in shifts if s.status != "CANCELLED" and s.starts_at <= at < s.ends_at]
    if not active:
        return {"status": "NOT_SCHEDULED", "confirmed": False, "until": None}
    for kind in ("LEAVE", "UNAVAILABLE", "ON_DUTY", "EMERGENCY_COVER", "ON_CALL"):
        match = [s for s in active if s.kind == kind]
        if match:
            s = max(match, key=lambda x: x.status == "CONFIRMED")
            return {"status": kind, "confirmed": s.status == "CONFIRMED", "until": s.ends_at, "shift_id": s.id}
    return {"status": "NOT_SCHEDULED", "confirmed": False, "until": None}  # pragma: no cover


def roster(db: Session, hospital_id: uuid.UUID, *, include_contact: bool, at: datetime | None = None
           ) -> list[dict[str, Any]]:
    at = at or utcnow()
    rows = db.execute(select(Doctor, DoctorAssignment).join(DoctorAssignment, DoctorAssignment.doctor_id == Doctor.id)
                      .where(DoctorAssignment.hospital_id == hospital_id, DoctorAssignment.is_active.is_(True))
                      .order_by(Doctor.full_name)).all()
    shifts = list_shifts(db, hospital_id, at - timedelta(days=1), at + timedelta(days=1))
    by_doc: dict[uuid.UUID, list[DutyShift]] = {}
    for s in shifts:
        by_doc.setdefault(s.doctor_id, []).append(s)
    out = []
    for doc, a in rows:
        item = {"id": doc.id, "full_name": doc.full_name, "specialty_code": doc.specialty_code,
                "qualification": doc.qualification, "verification_status": doc.verification_status,
                "department_id": a.department_id, "designation": a.designation,
                "availability": current_status(by_doc.get(doc.id, []), at)}
        if include_contact:
            item |= {"registration_number": doc.registration_number,
                     "registration_council": doc.registration_council, "phone": doc.phone, "email": doc.email,
                     "is_profile_owner": doc.created_by_hospital_id == hospital_id}
        out.append(item)
    return out
