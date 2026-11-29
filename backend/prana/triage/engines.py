"""Symptom-understanding models behind one interface.

A model only *structures* what the patient said (symptoms, duration, severity, urgency indicators) and suggests
a care need from the fixed taxonomy in ``matching.rules.NEEDS``. It never diagnoses and never decides alone:
``service.assess`` runs the clinical red-flag rules first and lets a model raise urgency but never lower it.

Engines:
* ``GeminiEngine`` - Google Gemini via the ``google-genai`` SDK (already used by the legacy chat triage).
* ``OllamaEngine`` - a local Ollama model (the legacy triage's optional tier-1 model).
* ``RulesEngine``  - no model; the deterministic fallback, clearly labelled as such.
"""

from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass, field
from typing import Any, Protocol

import httpx

from ..core.config import get_settings
from ..matching import rules

log = logging.getLogger("prana.triage")

URGENCIES = ("ROUTINE", "URGENT", "EMERGENCY")

INSTRUCTIONS = """You structure a patient's own description of their symptoms for a hospital-finding service in
Jammu & Kashmir, India. The text may be English, Hindi, Urdu or Hinglish, and may come from speech recognition.

Rules:
- Extract only what the patient actually said. Never invent symptoms, durations or history. If the patient does
  not mention a symptom (for example breathing trouble or chest pain), do not add it.
- Write every symptom name in plain English (translate Hindi/Urdu words), e.g. "fever", "chest pain".
- Do NOT diagnose and do not name diseases as conclusions.
- "need_code" must be one of the allowed codes below, or "UNSURE".
- "urgency" is how soon care is needed: EMERGENCY (now), URGENT (today) or ROUTINE.
  When in doubt, choose the more urgent option.
- "follow_up_questions": up to 3 short questions a nurse would ask next, in the patient's language.
- "summary_en": one neutral English sentence summarising what was reported, for hospital staff.

Translation hints (do not copy these words into the output):
bukhar/bukhaar = fever; khansi/khaansi = cough; sardi/zukaam = cold;
dard = pain; sir dard = headache; pet dard = stomach pain; seene/chhati mein dard = chest pain;
saans phoolna / saans lene mein dikkat = breathlessness; ulti = vomiting; dast = diarrhoea; chakkar = dizziness;
behosh = unconscious; khoon = blood/bleeding; daura/mirgi = seizure; lakwa = paralysis; chot = injury;
haddi tooti = broken bone; jal gaya = burn; garbh/pregnant = pregnancy; tez = high/strong; do din se = for two days;
kal se = since yesterday; papa/mummy/beta = father/mother/child (the patient may be a relative).

Examples:
- "papa ko do din se tez bukhar hai aur khansi bhi hai" -> symptoms: high fever, cough; duration: 2 days;
  need_code: GENERAL_CONSULTATION; urgency: ROUTINE (URGENT only if the patient is very old, very young or worsening).
- "seene mein dard aur paseena aa raha hai" -> symptoms: chest pain, sweating; need_code: CARDIAC_EMERGENCY;
  urgency: EMERGENCY.

Allowed need codes:
{needs}
"""

RESPONSE_SCHEMA: dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "symptoms": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "name": {"type": "STRING"}, "body_site": {"type": "STRING"}, "onset": {"type": "STRING"}},
            "required": ["name"]}},
        "duration_text": {"type": "STRING"},
        "severity_text": {"type": "STRING"},
        "urgency_indicators": {"type": "ARRAY", "items": {"type": "STRING"}},
        "need_code": {"type": "STRING"},
        "urgency": {"type": "STRING", "enum": list(URGENCIES)},
        "follow_up_questions": {"type": "ARRAY", "items": {"type": "STRING"}},
        "summary_en": {"type": "STRING"},
        "language_detected": {"type": "STRING"},
    },
    "required": ["symptoms", "need_code", "urgency", "summary_en"],
}


@dataclass
class EngineResult:
    provider: str
    model: str | None
    status: str  # OK | UNAVAILABLE | INVALID_OUTPUT | DISABLED
    latency_ms: int | None = None
    data: dict[str, Any] = field(default_factory=dict)
    error: str | None = None


class SymptomEngine(Protocol):
    provider: str
    model: str | None

    def extract(self, prompt: str) -> EngineResult: ...


def build_prompt(text: str, *, duration: str | None, severity: int | None, age: int | None,
                 history: str | None) -> str:
    needs = "\n".join(f"- {n.code}: {n.label}" for n in rules.NEEDS.values())
    parts = [INSTRUCTIONS.format(needs=needs), "Patient report:", text.strip()]
    if duration:
        parts.append(f"Patient-selected duration: {duration}")
    if severity:
        parts.append(f"Patient-rated severity (1-10): {severity}")
    if age is not None:
        parts.append(f"Age: {age}")
    if history:
        parts.append(f"Patient-reported history: {history.strip()}")
    return "\n".join(parts)


def validate_output(raw: Any) -> dict[str, Any] | None:
    """Keep only well-formed, allowed values. Anything else is dropped, never guessed."""
    if not isinstance(raw, dict):
        return None
    urgency = str(raw.get("urgency", "")).upper()
    if urgency not in URGENCIES:
        return None
    need = str(raw.get("need_code", "")).upper()

    def _strs(key: str, n: int, length: int) -> list[str]:
        return [x.strip()[:length] for x in (raw.get(key) or []) if isinstance(x, str) and x.strip()][:n]

    def _str(key: str, length: int) -> str | None:
        v = raw.get(key)
        return v.strip()[:length] if isinstance(v, str) and v.strip() else None

    symptoms = []
    for s in raw.get("symptoms") or []:
        if isinstance(s, dict) and isinstance(s.get("name"), str) and s["name"].strip():
            symptoms.append({k: s[k].strip()[:80] for k in ("name", "body_site", "onset")
                             if isinstance(s.get(k), str) and s[k].strip()})
    return {
        "symptoms": symptoms[:12],
        "duration_text": _str("duration_text", 80),
        "severity_text": _str("severity_text", 80),
        "urgency_indicators": _strs("urgency_indicators", 8, 120),
        "need_code": need if need in rules.NEEDS else None,
        "urgency": urgency,
        "follow_up_questions": _strs("follow_up_questions", 3, 160),
        "summary_en": _str("summary_en", 300),
        "language_detected": _str("language_detected", 24),
    }


def _safe_error(msg: str) -> str:
    low = msg.lower()
    if "api key" in low or "api_key" in low or "permission" in low or " 401" in low or " 403" in low:
        return "The model provider rejected the configured credentials"
    if "timeout" in low or "timed out" in low:
        return "The model did not answer in time"
    if "429" in low or "quota" in low or "exhausted" in low:
        return "The model provider's quota is exhausted"
    return "The model could not be reached"


class RulesEngine:
    provider, model = "rules", None

    def extract(self, prompt: str) -> EngineResult:
        return EngineResult(self.provider, None, "DISABLED")


class GeminiEngine:
    provider = "gemini"

    def __init__(self, api_key: str, model: str, timeout_s: float):
        self.api_key, self.model, self.timeout_s = api_key, model, timeout_s

    def extract(self, prompt: str) -> EngineResult:
        t0 = time.monotonic()
        try:
            from google import genai
            from google.genai import types

            client = genai.Client(api_key=self.api_key,
                                  http_options=types.HttpOptions(timeout=int(self.timeout_s * 1000)))
            resp = client.models.generate_content(
                model=self.model, contents=prompt,
                config=types.GenerateContentConfig(temperature=0.1, max_output_tokens=1024,
                                                   response_mime_type="application/json",
                                                   response_schema=RESPONSE_SCHEMA))
            text = resp.text or ""
        except Exception as exc:  # network, credentials, quota, timeout
            ms = int((time.monotonic() - t0) * 1000)
            log.warning("triage_model_failed", extra={"provider": self.provider, "model_name": self.model,
                                                     "error": str(exc)[:200]})
            return EngineResult(self.provider, self.model, "UNAVAILABLE", ms, error=_safe_error(str(exc)))
        ms = int((time.monotonic() - t0) * 1000)
        try:
            data = validate_output(json.loads(text))
        except ValueError:
            data = None
        if data is None:
            return EngineResult(self.provider, self.model, "INVALID_OUTPUT", ms, error="Model output failed validation")
        return EngineResult(self.provider, self.model, "OK", ms, data)


def _json_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """Gemini's OpenAPI-style schema (upper-case types) -> standard JSON Schema for Ollama structured output."""
    out: dict[str, Any] = {}
    for k, v in schema.items():
        if k == "type":
            out[k] = str(v).lower()
        elif isinstance(v, dict):
            out[k] = {kk: _json_schema(vv) if isinstance(vv, dict) else vv for kk, vv in v.items()} \
                if k == "properties" else _json_schema(v)
        else:
            out[k] = v
    return out


OLLAMA_SCHEMA = _json_schema(RESPONSE_SCHEMA)


class OllamaEngine:
    provider = "ollama"

    def __init__(self, url: str, model: str, timeout_s: float):
        self.url, self.model, self.timeout_s = url.rstrip("/"), model, timeout_s

    def extract(self, prompt: str) -> EngineResult:
        t0 = time.monotonic()
        try:
            r = httpx.post(f"{self.url}/api/generate", timeout=self.timeout_s,
                           json={"model": self.model, "stream": False, "format": OLLAMA_SCHEMA,
                                 "options": {"temperature": 0.1, "num_predict": 700},
                                 "prompt": prompt + "\nReply with one JSON object only."})
            r.raise_for_status()
            text = r.json()["response"]
        except Exception as exc:
            ms = int((time.monotonic() - t0) * 1000)
            log.warning("triage_model_failed", extra={"provider": self.provider, "model_name": self.model,
                                                     "error": str(exc)[:200]})
            return EngineResult(self.provider, self.model, "UNAVAILABLE", ms, error=_safe_error(str(exc)))
        ms = int((time.monotonic() - t0) * 1000)
        try:
            data = validate_output(json.loads(text))
        except ValueError:
            data = None
        if data is None:
            return EngineResult(self.provider, self.model, "INVALID_OUTPUT", ms, error="Model output failed validation")
        return EngineResult(self.provider, self.model, "OK", ms, data)


_override: SymptomEngine | None = None


def set_engine_for_tests(engine_: SymptomEngine | None) -> None:
    global _override
    _override = engine_


def engine() -> SymptomEngine:
    if _override is not None:
        return _override
    s = get_settings()
    choice = s.triage_model_provider
    if choice == "auto":
        choice = "gemini" if s.gemini_api_key else ("ollama" if s.ollama_url else "rules")
    if choice == "gemini" and s.gemini_api_key:
        return GeminiEngine(s.gemini_api_key, s.gemini_model, s.triage_model_timeout_seconds)
    if choice == "ollama" and s.ollama_url:
        return OllamaEngine(s.ollama_url, s.ollama_model, s.triage_model_timeout_seconds)
    return RulesEngine()
