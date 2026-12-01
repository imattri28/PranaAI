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
from . import engines, voice_reply
from .models import SymptomAssessment

ORDER = {"ROUTINE": 0, "URGENT": 1, "EMERGENCY": 2}
HIGH_SEVERITY = 8


def _min_urgency(a: str, b: str) -> str:
    return a if ORDER[a] <= ORDER[b] else b


def _raise_one(u: str) -> str:
    return {"ROUTINE": "URGENT", "URGENT": "EMERGENCY", "EMERGENCY": "EMERGENCY"}[u]


def _max_urgency(a: str, b: str) -> str:
    return a if ORDER[a] >= ORDER[b] else b


def assess(db: Session, principal: Principal, data: dict[str, Any]) -> tuple[SymptomAssessment, str | None]:
    text = data["symptoms_text"].strip()
    text_en = (data.get("translation_en") or "").strip() or None
    severity = data.get("severity")
    # Rules read the patient's words and, for speech in Hindi/Urdu, the English translation too.
    combined = f"{text}\n{text_en}" if text_en else text
    flags = rules.detect_red_flags(combined)
    basis: list[str] = []

    # 1. Deterministic clinical rules.
    rule_need = flags[0].need if flags else rules.interpret(combined)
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
    model_flagged_emergency = False
    eng = engines.engine()
    prompt = engines.build_prompt(combined, duration=data.get("duration"), severity=severity, age=data.get("age_years"),
                                  history=data.get("medical_history"))
    result = eng.extract(prompt)
    urgency, need = rule_urgency, rule_need
    if result.status == "OK":
        m = result.data
        # A model may raise urgency by at most one level, and never to EMERGENCY on its own: that needs a red-flag
        # rule. Small local models occasionally add symptoms that were never said; when a model thinks it is an
        # emergency and the rules do not, the patient is told to call 112/108 if worried (model_flagged_emergency).
        ceiling = "EMERGENCY" if flags else _min_urgency(_raise_one(rule_urgency), "URGENT")
        model_flagged_emergency = m["urgency"] == "EMERGENCY" and not flags
        suggested = m["urgency"]
        # Type of care: a red flag's need wins, then the rules' keyword match; the model fills in only when the
        # rules found nothing, and cannot choose an emergency-only need without a red flag.
        model_need = m.get("need_code")
        if not flags and not rule_need and model_need and rules.NEEDS[model_need].urgency != "EMERGENCY":
            need = model_need
            suggested = _max_urgency(suggested, rules.NEEDS[need].urgency)
        capped = suggested if ORDER[suggested] <= ORDER[ceiling] else ceiling
        if ORDER[capped] > ORDER[urgency]:
            basis.append(f"The symptom model suggested {suggested.lower()} care"
                         + (f"; raised to {capped.lower()} (a model can raise urgency by one level)"
                            if capped != suggested else "; we use the more urgent level"))
            urgency = capped
    if model_flagged_emergency:
        basis.append("The symptom model thought this could be an emergency, but no emergency warning sign was "
                     "recognised. If you are worried, call 112 or 108.")
    if need is None and not flags:
        need = "GENERAL_CONSULTATION"  # nothing specific recognised: a general check-up is the safe default
        basis.append("No specific type of care recognised; suggesting a general consultation")
    if not basis:
        basis.append("No warning signs found in your description")

    a = SymptomAssessment(
        patient_user_id=principal.user_id, symptoms_text=text, symptoms_text_en=text_en,
        input_mode=data.get("input_mode") or "TEXT",
        language=data.get("language"), duration=data.get("duration"), severity=severity,
        age_years=data.get("age_years"), medical_history=_clean(data.get("medical_history")),
        medications=_clean(data.get("medications")), allergies=_clean(data.get("allergies")),
        ruleset_version=rules.RULESET_VERSION, red_flags=[f.code for f in flags],
        model_provider=result.provider, model_name=result.model, model_status=result.status,
        model_latency_ms=result.latency_ms,
        extraction=({**result.data, "model_flagged_emergency": model_flagged_emergency}
                    if result.status == "OK" else {}),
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
        "reported": {"symptoms_text": a.symptoms_text, "symptoms_text_en": a.symptoms_text_en,
                     "input_mode": a.input_mode, "language": a.language,
                     "duration": a.duration, "severity": a.severity, "age_years": a.age_years,
                     "medical_history": a.medical_history, "medications": a.medications, "allergies": a.allergies},
        "rules": {"version": a.ruleset_version, "clinical_review_status": rules.CLINICAL_REVIEW_STATUS,
                  "red_flags": [{"code": c, "message": _FLAG_MESSAGES.get(c, c)} for c in a.red_flags]},
        "model": {"provider": a.model_provider, "name": a.model_name, "status": a.model_status,
                  "latency_ms": a.model_latency_ms, "extraction": a.extraction or None, "error": model_error},
        "decision": {"urgency": a.urgency, "basis": a.urgency_basis,
                     "model_flagged_emergency": bool((a.extraction or {}).get("model_flagged_emergency")),
                     "need": {"code": need.code, "label": need.label, "specialty": need.specialty,
                              "services": list(need.services), "resources": list(need.resources)} if need else None},
        "disclaimer": ("This is not a diagnosis. It organises what you told us so hospital staff can respond faster. "
                       "Qualified medical professionals make all treatment and admission decisions."),
        # Short pre-written reply in the patient's language (never model text), shown and read aloud.
        "reply": voice_reply.reply_for(a),
    }


def model_status() -> dict[str, Any]:
    eng = engines.engine()
    return {"provider": eng.provider, "model": eng.model, "model_configured": eng.provider != "rules",
            "ruleset_version": rules.RULESET_VERSION, "clinical_review_status": rules.CLINICAL_REVIEW_STATUS}
