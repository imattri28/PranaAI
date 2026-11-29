from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Integer, String, func
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from ..core.db import Base, UUIDPk

MODEL_STATUSES = ("OK", "UNAVAILABLE", "INVALID_OUTPUT", "DISABLED")


class SymptomAssessment(Base, UUIDPk):
    """One patient intake: what the patient reported, what the model extracted, and what the rules decided.

    Patient-reported fields, model output (``extraction``) and rule output (``red_flags``) are stored separately
    so every screen can say where a statement came from. Shared with a hospital only through a referral the
    patient consented to.
    """

    __tablename__ = "symptom_assessments"
    patient_user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"),
                                                       nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())

    # --- patient-reported ---
    symptoms_text: Mapped[str] = mapped_column(String(2000), nullable=False)
    # Machine translation to English of spoken Hindi/Urdu (speech service), so the rules can read it.
    symptoms_text_en: Mapped[str | None] = mapped_column(String(2000))
    input_mode: Mapped[str] = mapped_column(String(8), nullable=False, default="TEXT")  # TEXT | SPEECH
    language: Mapped[str | None] = mapped_column(String(8))
    duration: Mapped[str | None] = mapped_column(String(32))
    severity: Mapped[int | None] = mapped_column(Integer)
    age_years: Mapped[int | None] = mapped_column(Integer)
    medical_history: Mapped[str | None] = mapped_column(String(500))
    medications: Mapped[str | None] = mapped_column(String(500))
    allergies: Mapped[str | None] = mapped_column(String(500))

    # --- clinical rules (deterministic) ---
    ruleset_version: Mapped[str] = mapped_column(String(32), nullable=False)
    red_flags: Mapped[list[str]] = mapped_column(ARRAY(String(32)), nullable=False, default=list)

    # --- model output (labelled model-generated everywhere it is shown) ---
    model_provider: Mapped[str] = mapped_column(String(16), nullable=False)  # gemini | ollama | rules
    model_name: Mapped[str | None] = mapped_column(String(64))
    model_status: Mapped[str] = mapped_column(String(16), nullable=False)
    model_latency_ms: Mapped[int | None] = mapped_column(Integer)
    extraction: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)

    # --- combined decision ---
    need_code: Mapped[str | None] = mapped_column(String(40))
    urgency: Mapped[str] = mapped_column(String(16), nullable=False)
    urgency_basis: Mapped[list[str]] = mapped_column(ARRAY(String(200)), nullable=False, default=list)

    __table_args__ = (
        CheckConstraint("input_mode IN ('TEXT','SPEECH')", name="input_mode_valid"),
        CheckConstraint("severity IS NULL OR severity BETWEEN 1 AND 10", name="severity_range"),
        CheckConstraint("age_years IS NULL OR age_years BETWEEN 0 AND 120", name="age_range"),
        CheckConstraint("urgency IN ('ROUTINE','URGENT','EMERGENCY')", name="urgency_valid"),
        CheckConstraint("model_status IN ('OK','UNAVAILABLE','INVALID_OUTPUT','DISABLED')", name="model_status_valid"),
        Index("ix_symptom_assessments_patient", "patient_user_id", "created_at"),
    )
