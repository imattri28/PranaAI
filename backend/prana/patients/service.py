"""Patient profile and consent ledger (minimum-necessary data; every field optional except name)."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import service as audit
from ..core.errors import NotFound, ValidationFailed
from ..core.rbac import Principal
from ..core.security import utcnow
from ..geo.models import District
from .models import CONSENT_PURPOSES, ConsentRecord, PatientProfile

POLICY_VERSION = "2026-11"
PROFILE_FIELDS = ["full_name", "year_of_birth", "gender", "preferred_language", "home_district_id",
                  "emergency_contact_phone"]


def get_profile(db: Session, principal: Principal) -> PatientProfile:
    p = db.get(PatientProfile, principal.user_id)
    if p is None:
        raise NotFound("Patient profile not found")
    return p


def update_profile(db: Session, principal: Principal, data: dict[str, Any]) -> PatientProfile:
    from ..identity.service import normalise_phone

    p = get_profile(db, principal)
    before = audit.snapshot(p, PROFILE_FIELDS)
    if "home_district_code" in data:
        code = data.pop("home_district_code")
        if code is None:
            p.home_district_id = None
        else:
            d = db.execute(select(District).where(District.code == code)).scalar_one_or_none()
            if d is None:
                raise ValidationFailed("Unknown district", code="DISTRICT_UNKNOWN")
            p.home_district_id = d.id
    if data.get("emergency_contact_phone"):
        data["emergency_contact_phone"] = normalise_phone(data["emergency_contact_phone"])
    for k, v in data.items():
        setattr(p, k, v)
    if "full_name" in data:
        from ..identity.models import User

        db.get(User, principal.user_id).full_name = data["full_name"]
    audit.record(db, action="patient.profile_updated", entity_type="patient_profile", entity_id=p.user_id,
                 principal=principal, before=before, after=audit.snapshot(p, PROFILE_FIELDS))
    db.commit()
    return p


def active_consents(db: Session, user_id: uuid.UUID) -> list[ConsentRecord]:
    return list(db.execute(select(ConsentRecord).where(ConsentRecord.user_id == user_id,
                                                       ConsentRecord.withdrawn_at.is_(None))
                           .order_by(ConsentRecord.granted_at)).scalars())


def grant(db: Session, principal: Principal, purpose: str, *, recipient_hospital_id: uuid.UUID | None = None,
          commit: bool = True) -> ConsentRecord:
    if purpose not in CONSENT_PURPOSES:
        raise ValidationFailed("Unknown consent purpose", code="CONSENT_PURPOSE_INVALID")
    existing = db.execute(select(ConsentRecord).where(
        ConsentRecord.user_id == principal.user_id, ConsentRecord.purpose == purpose,
        ConsentRecord.withdrawn_at.is_(None),
        ConsentRecord.recipient_hospital_id.is_(None) if recipient_hospital_id is None
        else ConsentRecord.recipient_hospital_id == recipient_hospital_id)).scalar_one_or_none()
    if existing is not None:
        return existing
    c = ConsentRecord(user_id=principal.user_id, purpose=purpose, policy_version=POLICY_VERSION,
                      recipient_hospital_id=recipient_hospital_id)
    db.add(c)
    db.flush()
    audit.record(db, action="consent.granted", entity_type="consent", entity_id=c.id, principal=principal,
                 hospital_id=recipient_hospital_id, after={"purpose": purpose, "version": POLICY_VERSION})
    if commit:
        db.commit()
    return c


def withdraw(db: Session, principal: Principal, consent_id: uuid.UUID) -> ConsentRecord:
    c = db.get(ConsentRecord, consent_id)
    if c is None or c.user_id != principal.user_id or c.withdrawn_at is not None:
        raise NotFound("Consent not found")
    if c.purpose == "TERMS_OF_SERVICE":
        raise ValidationFailed("Withdrawing acceptance of the terms requires closing your account",
                               code="CONSENT_REQUIRED_FOR_SERVICE")
    c.withdrawn_at = utcnow()
    audit.record(db, action="consent.withdrawn", entity_type="consent", entity_id=c.id, principal=principal,
                 hospital_id=c.recipient_hospital_id, before={"purpose": c.purpose})
    # Withdrawing hospital-sharing consent cancels open requests to that hospital (they can no longer see them).
    if c.purpose == "SHARE_WITH_HOSPITAL" and c.recipient_hospital_id:
        from ..referrals import service as referrals

        referrals.cancel_open_for_consent(db, principal, c.id)
    db.commit()
    return c
