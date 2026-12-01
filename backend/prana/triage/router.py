from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from ..core import ratelimit
from ..core.deps import DB, require
from ..core.rbac import Perm, Principal
from . import service

router = APIRouter(tags=["symptom intake"])
Patient = Annotated[Principal, Depends(require(Perm.PATIENT_SELF))]

DURATIONS = ("LT_1H", "1_6H", "6_24H", "1_3D", "3_7D", "1_4W", "GT_1M")


class AssessmentIn(BaseModel):
    symptoms_text: str = Field(min_length=3, max_length=2000)
    translation_en: str | None = Field(None, max_length=2000,
                                       description="English translation of spoken Hindi/Urdu from /speech/transcribe")
    input_mode: Literal["TEXT", "SPEECH"] = "TEXT"
    language: str | None = Field(None, max_length=8, pattern=r"^[a-z]{2}(-[A-Z]{2})?$")
    duration: Literal[DURATIONS] | None = None  # type: ignore[valid-type]
    severity: int | None = Field(None, ge=1, le=10)
    age_years: int | None = Field(None, ge=0, le=120)
    medical_history: str | None = Field(None, max_length=500)
    medications: str | None = Field(None, max_length=500)
    allergies: str | None = Field(None, max_length=500)


@router.get("/triage/status", summary="Which symptom model is configured (no secrets)")
def status():
    return service.model_status()


@router.post("/triage/assessments", status_code=201,
             summary="Structure a patient's symptoms: red-flag rules + optional model (never a diagnosis)")
def create(body: AssessmentIn, principal: Patient, db: DB):
    ratelimit.hit(f"triage:user:{principal.user_id}", 30, 3600)
    a, err = service.assess(db, principal, body.model_dump())
    return service.serialise(a, model_error=err)


@router.get("/triage/assessments", summary="The patient's own symptom checks (most recent first)")
def list_mine(principal: Patient, db: DB):
    from sqlalchemy import select

    from .models import SymptomAssessment

    rows = db.execute(select(SymptomAssessment).where(SymptomAssessment.patient_user_id == principal.user_id)
                      .order_by(SymptomAssessment.created_at.desc()).limit(50)).scalars()
    return {"items": [service.serialise(a) for a in rows]}


@router.get("/triage/assessments/{assessment_id}")
def get_one(assessment_id: uuid.UUID, principal: Patient, db: DB):
    return service.serialise(service.get_own(db, principal, assessment_id))
