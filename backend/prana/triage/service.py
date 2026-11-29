"""Patient symptom intake: clinical red-flag rules first, then an optional model, then a combined decision.

Safety properties (tested in tests/api_v1/test_triage.py):
* Red-flag rules run on every assessment, before and independently of any model.
* A model may RAISE urgency, never lower it below what the rules decided.
* A model's suggested need is accepted only from the fixed taxonomy; a red flag's need always wins.
* If the model is unavailable or returns invalid output, the rules result is used and labelled as such.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.orm import Session

from ..core.errors import NotFound
from ..core.rbac import Principal
from ..matching import rules
from . import engines
from .models import SymptomAssessment

ORDER = {"ROUTINE": 0, "URGENT": 1, "EMERGENCY": 2}
HIGH_SEVERITY = 8


def _max_urgency(a: str, b: str) -> str:
    return a if ORDER[a] >= ORDER[b] else b


def assess(db: Session, principal: Principal, data: dict[str, Any]) -> tuple[SymptomAssessment, str | None]:
    text = data["symptoms_text"].strip()
    severity = data.get("severity")
    flags = rules.detect_red_flags(text)
    basis: list[str] = []

    # 1. Deterministic clinical rules.
    rule_need = flags[0].need if flags else rules.interpret(text)
    if flags:
        rule_urgency = "EMERGENCY"
        basis += [f"Emergency warning sign: {f.message}" for f in flags]
    else:
        rule_urgency = rules.NEEDS[rule_need].urgency if rule_need else "ROUTINE"
        if rule_need:
            basis.append(f"Symptom rules matched: {rules.NEEDS[rule_need].label}")
    if severity is not None and severity >= HIGH_SEVERITY and ORDER[rule_urgency] < ORDER["URGENT"]:
        rule_urgency = "URGENT"
        basis.append(f"You rated the severity {severity}/10")

    # 2. Optional model: structures the report and may raise urgency.
    eng = engines.engine()
    prompt = engines.build_prompt(text, duration=data.get("duration"), severity=severity, age=data.get("age_years"),
                                  history=data.get("medical_history"))
    result = eng.extract(prompt)
    urgency, need = rule_urgency, rule_need
    if result.status == "OK":
        m = result.data
        if ORDER[m["urgency"]] > ORDER[urgency]:
            basis.append(f"The symptom model suggested {m['urgency'].lower()} care; we use the more urgent level")
        urgency = _max_urgency(urgency, m["urgency"])
        if not flags and m.get("need_code"):
            need = m["need_code"]
            nu = rules.NEEDS[need].urgency
            if nu in ORDER and ORDER[nu] > ORDER[urgency]:
                urgency = nu
    if not basis:
        basis.append("No warning signs found in your description")

    a = SymptomAssessment(
        patient_user_id=principal.user_id, symptoms_text=text, input_mode=data.get("input_mode") or "TEXT",
        language=data.get("language"), duration=data.get("duration"), severity=severity,
        age_years=data.get("age_years"), medical_history=_clean(data.get("medical_history")),
        medications=_clean(data.get("medications")), allergies=_clean(data.get("allergies")),
        ruleset_version=rules.RULESET_VERSION, red_flags=[f.code for f in flags],
        model_provider=result.provider, model_name=result.model, model_status=result.status,
        model_latency_ms=result.latency_ms, extraction=result.data if result.status == "OK" else {},
        need_code=need, urgency=urgency, urgency_basis=[b[:200] for b in basis])
    db.add(a)
    db.commit()
    db.refresh(a)
    return a, result.error


def _clean(v: str | None) -> str | None:
    v = (v or "").strip()
    return v or None


def get_own(db: Session, principal: Principal, assessment_id: uuid.UUID) -> SymptomAssessment:
    a = db.get(SymptomAssessment, assessment_id)
    if a is None or a.patient_user_id != principal.user_id:
        raise NotFound("Assessment not found")
    return a


_FLAG_MESSAGES = {f.code: f.message for f in rules.RED_FLAGS}


def serialise(a: SymptomAssessment, *, model_error: str | None = None) -> dict[str, Any]:
    need = rules.NEEDS.get(a.need_code) if a.need_code else None
    return {
        "id": a.id,
        "created_at": a.created_at,
        "reported": {"symptoms_text": a.symptoms_text, "input_mode": a.input_mode, "language": a.language,
                     "duration": a.duration, "severity": a.severity, "age_years": a.age_years,
                     "medical_history": a.medical_history, "medications": a.medications, "allergies": a.allergies},
        "rules": {"version": a.ruleset_version, "clinical_review_status": rules.CLINICAL_REVIEW_STATUS,
                  "red_flags": [{"code": c, "message": _FLAG_MESSAGES.get(c, c)} for c in a.red_flags]},
        "model": {"provider": a.model_provider, "name": a.model_name, "status": a.model_status,
                  "latency_ms": a.model_latency_ms, "extraction": a.extraction or None, "error": model_error},
        "decision": {"urgency": a.urgency, "basis": a.urgency_basis,
                     "need": {"code": need.code, "label": need.label, "specialty": need.specialty,
                              "services": list(need.services), "resources": list(need.resources)} if need else None},
        "disclaimer": ("This is not a diagnosis. It organises what you told us so hospital staff can respond faster. "
                       "Qualified medical professionals make all treatment and admission decisions."),
    }


def model_status() -> dict[str, Any]:
    eng = engines.engine()
    return {"provider": eng.provider, "model": eng.model, "model_configured": eng.provider != "rules",
            "ruleset_version": rules.RULESET_VERSION, "clinical_review_status": rules.CLINICAL_REVIEW_STATUS}
