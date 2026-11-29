"""Prana AI — FastAPI backend: routes, triage engine, routing/survival score, bed
soft-locks, WebSocket ER events, SMS/USSD simulator and mock ABHA (spec §§3, 7, 9).

Owns HTTP/WS concerns only (§5.1): ML lives in ml_predictor.py, vision in
vision_crowd.py, data/state in hospital_data.py.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import logging
import math
import os
import re
import secrets
from contextlib import asynccontextmanager
from datetime import timedelta, timezone
from typing import Literal, Optional

import httpx
from fastapi import Depends, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import hospital_data as hd
import clinic
from prana.app_setup import install_platform
from prana.core.errors import v1_validation_handler
import ml_predictor as mp
import vision_crowd as vc
import auth_security as sec
import auth_sessions as ses
import staff_auth
import rate_limiter as rl
import auth_notifications as notifier
from auth_security import _b64u as _b64u, _b64u_dec as _b64u_dec  # re-exported for family_circle
# Phase 2 modules are imported further down (after shared helpers are defined) to
# avoid a circular import: they `from main import ...` at their own module top.

VERSION = "1.0.0"
LOCK_TTL_SECONDS = int(os.getenv("LOCK_TTL_SECONDS", "900"))   # §9.4, overridable for §16.3 tests
OLLAMA_URL = os.getenv("OLLAMA_URL", "").strip()
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3")
WEATHER_SEVERITY = int(os.getenv("WEATHER_SEVERITY", "0"))
WEIGHTS = {"travel": 0.35, "beds": 0.25, "equipment": 0.25, "er_wait": 0.15}  # §9.3 step 4
ROAD_FACTOR = 1.35        # winding hill roads (§9.3)
BASE_SPEED_KMH = 45.0     # ambulance on plains
IST = hd.IST

logging.basicConfig(level=logging.INFO, format="%(name)s | %(levelname)s | %(message)s")
log = logging.getLogger("prana.main")

STATE_LOCK = asyncio.Lock()  # serializes every lock/bed mutation (§9.4)
# Session-signing secret. Regenerated per process unless AUTH_SECRET is pinned, so staff
# sessions expire on backend restart — acceptable for the in-memory prototype (§8).
AUTH_SECRET = os.getenv("AUTH_SECRET") or secrets.token_hex(32)
AUTH_TTL_SECONDS = int(os.getenv("AUTH_TTL_SECONDS", str(12 * 3600)))


# ------------------------------------------------------------------ request models (§8)

Mode = Literal["RED", "GREEN"]


class Vitals(BaseModel):
    spo2: Optional[int] = Field(None, ge=50, le=100)
    heart_rate: Optional[int] = Field(None, ge=20, le=250)
    systolic_bp: Optional[int] = Field(None, ge=40, le=260)
    temp_c: Optional[float] = Field(None, ge=30, le=45)


class TriageRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=1000)
    language_hint: Optional[str] = None
    age: Optional[int] = Field(None, ge=0, le=120)
    vitals: Optional[Vitals] = None
    abha_id: Optional[str] = None


class RouteRequest(BaseModel):
    lat: float
    lon: float
    mode: Mode
    esi_level: Optional[int] = Field(None, ge=1, le=5)
    required_infrastructure: list[str] = Field(default_factory=list)
    max_results: int = Field(3, ge=1, le=10)


class DispatchPatient(BaseModel):
    name: str = "Demo Patient"
    age: Optional[int] = None
    sex: Optional[str] = None
    abha_id: Optional[str] = None


class DispatchTriage(BaseModel):
    esi_level: int = Field(..., ge=1, le=5)
    category: str = "GENERAL"
    matched_symptoms: list[str] = Field(default_factory=list)
    required_infrastructure: list[str] = Field(default_factory=list)


class Origin(BaseModel):
    lat: float
    lon: float


class DispatchRequest(BaseModel):
    hospital_id: str
    patient: DispatchPatient = Field(default_factory=DispatchPatient)
    triage: DispatchTriage
    origin: Origin
    eta_min: Optional[int] = None
    patient_email: Optional[str] = None   # Phase 2: logged-in patient email


class OpdRequest(BaseModel):
    lat: float
    lon: float
    esi_level: Optional[int] = Field(None, ge=1, le=5)
    category: Optional[str] = None
    patient_name: Optional[str] = None


class VisionRequest(BaseModel):
    hospital_id: Optional[str] = None
    image_base64: str


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)
    captcha_token: Optional[str] = None


# ----------------------------------------------------- Auth sessions (shared, staff + patient)
# HMAC-signed expiring token carried in a revocable JTI session registry (R-01).
# Legacy tokens without JTI still verify by signature but cannot be revoked.

def _token_from_request(request: Request) -> str:
    auth = request.headers.get("Authorization", "")
    return auth[7:].strip() if auth.startswith("Bearer ") else request.query_params.get("token", "")


def _staff_identity(token: str) -> Optional[dict]:
    return ses.verify_session(token, "staff")


async def require_staff(request: Request) -> dict:
    creds = _staff_identity(_token_from_request(request))
    if creds is None:
        raise ApiError(401, "UNAUTHORIZED", "ER staff sign-in required")
    return creds


async def require_patient(request: Request) -> dict:
    data = ses.verify_session(_token_from_request(request), "patient")
    if data is None:
        raise ApiError(401, "UNAUTHORIZED", "Patient sign-in required")
    rec = pat.get_patient_by_email(data.get("sub", ""))
    if rec is None or not rec.get("email_verified"):
        raise ApiError(403, "VERIFICATION_REQUIRED", "Email verification required")
    return data


async def require_staff_or_patient(request: Request) -> dict:
    """Accept either a staff or patient session (for logout / sessions endpoints)."""
    token = _token_from_request(request)
    data = ses.verify_session(token, "staff")
    if data is not None:
        return data
    data = ses.verify_session(token, "patient")
    if data is None:
        raise ApiError(401, "UNAUTHORIZED", "Sign-in required")
    return data


# ------------------------------------------------------------------- error envelope (§7.1)

class ApiError(HTTPException):
    def __init__(self, status_code: int, code: str, message: str, details: dict | None = None):
        super().__init__(status_code=status_code, detail={"code": code, "message": message,
                                                          "details": details or {}})


def _envelope(code: str, message: str, details: dict) -> dict:
    return {"error": {"code": code, "message": message, "details": details}}


_STATUS_TO_CODE = {400: "VALIDATION_ERROR", 401: "UNAUTHORIZED", 404: "NOT_FOUND",
                   409: "LOCK_CONFLICT", 410: "LOCK_EXPIRED", 422: "VALIDATION_ERROR",
                   500: "INTERNAL_ERROR"}


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError):
        platform_response = v1_validation_handler(request, exc)  # /api/v1 uses the platform envelope
        if platform_response is not None:
            return platform_response
        details = {"errors": exc.errors()[:5]} if exc.errors() else {}
        return _json(422, _envelope("VALIDATION_ERROR", "Request validation failed", details))

    @app.exception_handler(HTTPException)
    async def _http(request: Request, exc: HTTPException):
        if isinstance(exc.detail, dict) and "code" in exc.detail:
            code, message = exc.detail["code"], exc.detail.get("message", "error")
            details = exc.detail.get("details", {})
        else:
            code = _STATUS_TO_CODE.get(exc.status_code, "INTERNAL_ERROR")
            message, details = str(exc.detail), {}
        headers = {}
        if exc.status_code == 429 and "retry_after" in details:
            headers["Retry-After"] = str(details["retry_after"])
        return _json(exc.status_code, _envelope(code, message, details), headers)

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception):
        log.error("api | unhandled | path=%s error=%s", request.url.path, exc)
        return _json(500, _envelope("INTERNAL_ERROR", "Unexpected server error", {}))


def _json(status: int, payload: dict, headers: dict | None = None):
    from fastapi.responses import JSONResponse
    return JSONResponse(status_code=status, content=payload, headers=headers)


# ------------------------------------------------------- triage engine: text + rules (§9.2)

_HINGLISH = {
    "seene": "chest", "seena": "chest", "sine": "chest", "chhati": "chest", "chati": "chest",
    "dard": "pain", "paseena": "sweating", "paseene": "sweating", "pasina": "sweating",
    "bukhaar": "fever", "bukhar": "fever", "khansi": "cough", "khaansi": "cough",
    "kansi": "cough", "sardi": "cold", "jukaam": "flu", "khoon": "bleeding", "koon": "bleeding",
    "saans": "breath", "saanso": "breath", "behosh": "unresponsive", "lakwa": "paralysis",
    "lakva": "paralysis", "pet": "stomach", "sir": "head", "moch": "sprain", "daura": "seizure",
    "mirgi": "seizure", "gaya": "", "gaye": "",
}

_STOPWORDS = {
    # roman fillers
    "ka", "ki", "ke", "ko", "koi", "mein", "me", "se", "par", "aur", "ya", "bhi", "hai",
    "hain", "ho", "hoon", "hon", "tha", "thi", "the", "raha", "rahi", "rahe", "kar",
    "karo", "kya", "papa", "mera", "meri", "mere", "a", "an", "the", "my", "our", "your",
    "his", "her", "its", "is", "are", "was", "were", "be", "been", "has", "have", "had",
    "do", "does", "did", "will", "would", "can", "cannot", "cant", "could", "and", "or",
    "but", "of", "in", "on", "at", "to", "for", "with", "from", "since", "very", "much",
    "please", "help", "t", "s", "re", "ve", "ll", "don", "doesn", "didn", "won", "2",
    "days", "day", "week", "month",
    # devanagari fillers (never drop नहीं / not / no — they are clinically meaningful)
    "का", "की", "के", "को", "में", "है", "हैं", "और", "भी", "या", "से", "पर", "ने", "कोई",
    "बहुत", "था", "थी", "थे", "रहा", "रही", "रहे", "गया", "गयी", "गई", "हो", "हूँ", "हूं",
    "मुझे", "पापा", "मेरे", "मेरी", "कर",
}

_DEVANAGARI = re.compile(r"[\u0900-\u097F]")


def normalize_text(text: str) -> str:
    """Lowercase, strip punctuation, map Hinglish spellings, drop filler words (§9.2).
    Applied to both input text and symptom keywords so matching stays symmetric."""
    text = re.sub(r"[^a-z\u0900-\u097F\s]", " ", text.lower())
    out = []
    for tok in text.split():
        tok = _HINGLISH.get(tok, tok)
        if tok and tok not in _STOPWORDS:
            out.append(tok)
    return " ".join(out)


_SYMPTOM_KEYWORDS: dict[str, list[str]] = {
    key: [nk for nk in (normalize_text(kw) for kw in row["keywords"]) if nk]
    for key, row in hd.SYMPTOM_TABLE.items()
}
_REDFLAGS = [normalize_text(w) for w in hd.RED_FLAG_WORDS if normalize_text(w)]


def _detect_language(text: str) -> str:
    if _DEVANAGARI.search(text):
        return "hindi"
    raw_tokens = set(re.sub(r"[^a-z\s]", " ", text.lower()).split())
    if raw_tokens & set(_HINGLISH):
        return "hinglish"
    return "english"


def _apply_escalations(esi: int, age: Optional[int], vitals: Optional[Vitals],
                       sweating: bool = False) -> tuple[int, list[str]]:
    """§9.2 escalation modifiers: lower ESI (more severe), floor at 1, record reason."""
    reasons: list[str] = []
    v = vitals or Vitals()
    if (v.spo2 is not None and v.spo2 < 85) or (v.systolic_bp is not None and v.systolic_bp < 80):
        if esi > 1:
            reasons.append("spo2<85 or sbp<80")
        esi = 1
    elif v.spo2 is not None and v.spo2 < 92:
        if esi > 2:
            reasons.append("spo2<92")
        esi = min(esi, 2)
    if v.heart_rate is not None and (v.heart_rate > 130 or v.heart_rate < 45):
        if esi > 1:
            reasons.append("heart_rate out of range")
        esi = max(1, esi - 1)
    if age is not None and (age >= 65 or age <= 1) and esi <= 3:
        if esi > 1:
            reasons.append("age>=65 or age<=1")
        esi = max(1, esi - 1)
    if sweating and esi > 2:   # sweating alongside chest pain
        reasons.append("sweating with chest pain")
        esi = 2
    return esi, reasons


def _rule_triage(text: str, age: Optional[int], vitals: Optional[Vitals]) -> dict:
    norm = normalize_text(text)
    matched = [key for key, kws in _SYMPTOM_KEYWORDS.items() if any(kw in norm for kw in kws)]
    if matched:
        primary = min(matched, key=lambda k: hd.SYMPTOM_TABLE[k]["base_esi"])
        row = hd.SYMPTOM_TABLE[primary]
        esi = row["base_esi"]
        infra = sorted({i for k in matched
                        if hd.SYMPTOM_TABLE[k]["base_esi"] <= 2
                        for i in hd.SYMPTOM_TABLE[k]["infrastructure"]}
                       | set(row["infrastructure"]))
        category = row["category"]
        advice = hd.ADVICE.get(category, hd.ADVICE["DEFAULT"])
    else:
        primary, esi, matched = None, 4, []
        infra = ["opd"]
        category = "GENERAL"
        advice = hd.ADVICE["DEFAULT"]
        if any(flag in norm for flag in _REDFLAGS):
            esi, advice = 2, hd.ADVICE["GENERAL"]
    sweating = "sweating" in norm and primary == "CHEST_PAIN"
    esi, reasons = _apply_escalations(esi, age, vitals, sweating)
    if not matched and esi >= 4:
        advice = hd.ADVICE["GENERAL"]
    return {"esi_level": esi, "mode": "RED" if esi <= 2 else "GREEN", "category": category,
            "matched_symptoms": matched, "required_infrastructure": infra,
            "escalation_reasons": reasons, "advice": advice[:200]}


_ollama_probe: dict = {"done": False, "ok": False}


async def _ollama_available() -> bool:
    if not OLLAMA_URL:
        return False
    if not _ollama_probe["done"]:
        try:
            async with httpx.AsyncClient(timeout=1.0) as client:
                await client.get(OLLAMA_URL)
            _ollama_probe["ok"] = True
        except Exception:
            _ollama_probe["ok"] = False
        _ollama_probe["done"] = True
    return _ollama_probe["ok"]


async def _llm_triage(text: str, age: Optional[int]) -> Optional[int]:
    """Tier 1 (optional): local Ollama model, strict JSON, 2.5 s budget (§9.2)."""
    if not OLLAMA_URL:
        return None
    prompt = (
        "You are an ER triage assistant. Classify the emergency severity (ESI 1-5, "
        "1 = most urgent) of this patient report. Reply with JSON only: "
        '{"esi_level": <int 1-5>}. Patient: ' + text[:500]
        + (f" Age: {age}." if age is not None else "")
    )
    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            r = await client.post(f"{OLLAMA_URL}/api/generate",
                                  json={"model": OLLAMA_MODEL, "prompt": prompt,
                                        "stream": False, "format": "json"})
            data = json.loads(r.json()["response"])
            esi = int(data["esi_level"])
            return esi if 1 <= esi <= 5 else None
    except Exception as exc:
        log.warning("triage | llm_unavailable | reason=%s", exc)
        return None


async def run_triage(req: TriageRequest) -> dict:
    t0 = asyncio.get_event_loop().time()
    result = _rule_triage(req.text, req.age, req.vitals)
    method = "rules"
    llm_esi = await _llm_triage(req.text, req.age)
    if llm_esi is not None:
        result["esi_level"] = min(llm_esi, result["esi_level"])  # never trust LLM to lower ESI
        result["mode"] = "RED" if result["esi_level"] <= 2 else "GREEN"
        method = "llm"
    result["language_detected"] = _detect_language(req.text)
    result["method"] = method
    result["latency_ms"] = int((asyncio.get_event_loop().time() - t0) * 1000)
    log.info("triage | classified | esi=%s mode=%s matched=%s method=%s",
             result["esi_level"], result["mode"], result["matched_symptoms"], method)
    return result


# ------------------------------------------------- routing & survival score (§9.3)

def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _travel(dist_km: float, gradient_pct: float) -> float:
    eff = max(15.0, BASE_SPEED_KMH * (1 - 0.015 * gradient_pct))
    return dist_km / eff * 60.0


def bed_features(h: hd.Hospital) -> dict:
    now = hd.now_utc().astimezone(IST)
    flow = hd.FLOW.get(h.hospital_id, {"admissions_3h": 0, "discharges_3h": 0})
    return {"hour": now.hour, "dow": now.weekday(), "occupied": h.occupied_icu,
            "total_icu": h.total_icu, "admissions_3h": flow["admissions_3h"],
            "discharges_3h": flow["discharges_3h"], "surge_flag": hd.surge_flag(now),
            "weather_severity": WEATHER_SEVERITY}


def _infra_check(h: hd.Hospital, required: list[str]) -> tuple[float, list[str]]:
    if not required:
        return 1.0, []
    ok = [i for i in required if h.equipment.get(i) is True or i in h.specialists_on_duty]
    return len(ok) / len(required), [i for i in required if i not in ok]


def score_hospitals(lat: float, lon: float, mode: str, esi_level: Optional[int],
                    required: list[str], max_results: int = 3) -> dict:
    if not hd.HOSPITALS:  # §7.5: only case for NO_CANDIDATE_HOSPITAL
        raise ApiError(404, "NO_CANDIDATE_HOSPITAL", "Hospital table is empty")
    required = required or (["opd"] if mode == "GREEN" else [])
    types = ("TERTIARY", "DISTRICT") if mode == "RED" else ("PHC", "CLINIC", "DISTRICT")
    cands = [h for h in hd.hospitals() if h.type in types]

    excluded, scored = [], []
    for h in cands:
        dist = _haversine_km(lat, lon, h.lat, h.lon) * ROAD_FACTOR
        travel = _travel(dist, h.avg_road_gradient_pct)
        readiness, missing = _infra_check(h, required)
        held = hd.held_icu(h.hospital_id)
        if mode == "RED":
            pred = mp.predict_free_beds(bed_features(h))
            bed_ok = (pred["value"] - held) >= 1
            t = max(0.0, 1 - travel / 90)
            b = min(1.0, max(0.0, pred["value"]) / 3)
            w = 1 - min(h.er_wait_min / 60, 1)
            score = 100 * (WEIGHTS["travel"] * t + WEIGHTS["beds"] * b
                           + WEIGHTS["equipment"] * readiness + WEIGHTS["er_wait"] * w)
            hard_pass = not missing and bed_ok
            entry = {"hospital": h, "distance_km": round(dist, 1), "travel_time_min": round(travel, 1),
                     "predicted_free_icu_60m": pred["value"], "er_wait_min": h.er_wait_min,
                     "equipment_readiness": round(readiness, 2), "survival_score": round(score, 1),
                     "score_breakdown": {"travel": round(t, 2), "beds": round(b, 2),
                                         "equipment": round(readiness, 2), "er_wait": round(w, 2)}}
        else:
            wait = math.ceil(h.opd_queue * h.avg_consult_min / max(1, h.opd_doctors))  # §7.8
            t = max(0.0, 1 - travel / 90)
            q = 1 - min(wait / 120, 1)
            score = 100 * (0.5 * t + 0.5 * q)
            hard_pass = not missing
            entry = {"hospital": h, "distance_km": round(dist, 1), "travel_time_min": round(travel, 1),
                     "predicted_free_icu_60m": None, "er_wait_min": h.er_wait_min,
                     "equipment_readiness": round(readiness, 2), "survival_score": round(score, 1),
                     "score_breakdown": {"travel": round(t, 2), "queue": round(q, 2)}}
        if hard_pass:
            entry["warnings"] = []
            scored.append(entry)
        else:
            reason = f"missing:{missing[0]}" if missing else "no_predicted_icu_bed"
            excluded.append({"hospital_id": h.hospital_id, "name": h.name, "reason": reason})
            entry["warnings"] = [f"HARD_FILTER_RELAXED: missing {m}" for m in missing] or \
                                ["HARD_FILTER_RELAXED: no predicted ICU bed"]
            entry["_relaxed"] = True
            scored.append(entry)

    if not any(not e.get("_relaxed") for e in scored):   # §7.5: relax rather than empty list
        pool = scored
    else:
        pool = [e for e in scored if not e.get("_relaxed")]
    pool.sort(key=lambda e: (-e["survival_score"], e["travel_time_min"]))
    hd.LAST_ROUTE[:] = [e["hospital"].hospital_id for e in pool]

    recs = []
    for rank, e in enumerate(pool[:max_results], start=1):
        h = e["hospital"]
        recs.append({"rank": rank, "hospital_id": h.hospital_id, "name": h.name, "type": h.type,
                     "distance_km": e["distance_km"], "travel_time_min": e["travel_time_min"],
                     "predicted_free_icu_60m": e["predicted_free_icu_60m"],
                     "er_wait_min": e["er_wait_min"],
                     "equipment_readiness": e["equipment_readiness"],
                     "survival_score": e["survival_score"], "score_breakdown": e["score_breakdown"],
                     "route_polyline": [[lat, lon], [h.lat, h.lon]],
                     "warnings": e["warnings"]})
    return {"mode": mode, "recommendations": recs, "excluded": excluded,
            "method": {"bed_predictor": mp.STATUS["method"]}}


# ------------------------------------------------------------- hospital snapshots & ABHA

def hospital_snapshot(h: hd.Hospital) -> dict:
    free = hd.free_icu(h)
    pred = mp.predict_free_beds(bed_features(h)) if h.total_icu > 0 else {"value": 0.0}
    return {"hospital_id": h.hospital_id, "name": h.name, "type": h.type, "lat": h.lat,
            "lon": h.lon, "elevation_m": h.elevation_m,
            "avg_road_gradient_pct": h.avg_road_gradient_pct, "total_icu": h.total_icu,
            "occupied_icu": h.occupied_icu, "held_icu": hd.held_icu(h.hospital_id),
            "free_icu": free, "predicted_free_icu_60m": pred["value"],
            "equipment": h.equipment, "specialists_on_duty": h.specialists_on_duty,
            "er_wait_min": h.er_wait_min, "er_crowd": h.er_crowd, "opd_queue": h.opd_queue,
            "opd_doctors": h.opd_doctors, "er_doctors": h.er_doctors}


def abha_bundle(abha_id: str) -> dict:
    """Mock FHIR R4 Bundle (§7.12); unknown IDs get a deterministic anonymous record."""
    rec = hd.ABHA_RECORDS.get(abha_id)
    if rec is None:
        seed = int.from_bytes(hashlib.md5(abha_id.encode()).digest()[:4], "big")
        rec = {"name": "Anonymous Patient", "sex": "male" if seed % 2 else "female",
               "birth_date": f"{1950 + seed % 60}-01-01",
               "conditions": [["Hypertension", "None", "Type 2 Diabetes"][seed % 3]],
               "allergies": [], "medications": []}
    entries = [{"resource": {"resourceType": "Patient", "id": abha_id,
                             "name": [{"text": rec["name"]}], "gender": rec["sex"],
                             "birthDate": rec["birth_date"]}}]
    for c in rec["conditions"]:
        entries.append({"resource": {"resourceType": "Condition",
                                     "code": {"text": c}, "clinicalStatus": {"text": "active"}}})
    for a in rec["allergies"]:
        entries.append({"resource": {"resourceType": "AllergyIntolerance", "code": {"text": a}}})
    for m in rec["medications"]:
        entries.append({"resource": {"resourceType": "MedicationStatement",
                                     "medicationCodeableConcept": {"text": m},
                                     "status": "active"}})
    return {"resourceType": "Bundle", "type": "collection", "entry": entries}


# ------------------------------------------------------------- WebSocket manager (§7.13)

class Dashboards:
    def __init__(self):
        self.rooms: dict[str, set[WebSocket]] = {}

    def connect(self, hid: str, ws: WebSocket) -> None:
        self.rooms.setdefault(hid, set()).add(ws)

    def disconnect(self, hid: str, ws: WebSocket) -> None:
        self.rooms.get(hid, set()).discard(ws)

    def count(self, hid: str) -> int:
        return len(self.rooms.get(hid, ()))

    async def broadcast(self, hid: str, event: str, data: dict) -> int:
        envelope = {"event": event, "ts": hd.iso(hd.now_utc()), "hospital_id": hid, "data": data}
        sent = 0
        for ws in list(self.rooms.get(hid, ())):
            try:
                await ws.send_json(envelope)
                sent += 1
            except Exception:
                self.disconnect(hid, ws)
        return sent


DASH = Dashboards()


def _bed_state(h: hd.Hospital) -> dict:
    return {"total_icu": h.total_icu, "occupied_icu": h.occupied_icu,
            "held_icu": hd.held_icu(h.hospital_id), "free_icu": hd.free_icu(h),
            "predicted_free_60m": mp.predict_free_beds(bed_features(h))["value"]
            if h.total_icu > 0 else 0.0}


# ------------------------------------------------- Phase 2 imports (post-defs; avoids circular import)
# These modules do `from main import <helpers>` at their module top, so they must be
# imported only after the helpers they need (_haversine_km, ApiError, DASH, _bed_state,
# auth helpers, …) are defined above.
import gemini_triage as gt   # noqa: E402
import family_circle as fc   # noqa: E402
import osrm_router as orr    # noqa: E402
import ambulance as amb      # noqa: E402
import patient_auth as pat   # noqa: E402


# ------------------------------------------------------------ locks (§9.4) & dispatch (§7.6)

def _new_lock_id() -> str:
    day = hd.now_utc().strftime("%Y%m%d")
    hd.LOCK_SEQ[day] = hd.LOCK_SEQ.get(day, 0) + 1
    return f"LK-{day}-{hd.LOCK_SEQ[day]:04d}"


async def _create_lock(hospital_id: str, patient: DispatchPatient, triage: DispatchTriage,
                       origin: Origin, eta_min: Optional[int],
                       patient_email: Optional[str] = None) -> dict:
    h = hd.get_hospital(hospital_id)
    if h is None:
        raise ApiError(404, "NOT_FOUND", f"Unknown hospital {hospital_id}")
    async with STATE_LOCK:
        now = hd.now_utc()
        held = hd.held_icu(hospital_id, hd.iso(now))
        if h.total_icu - h.occupied_icu - held <= 0:
            alts = [hid for hid in hd.LAST_ROUTE if hid != hospital_id][:2]
            raise ApiError(409, "LOCK_CONFLICT", "No free ICU bed to lock",
                           {"alternatives": alts})
        lock = hd.BedLock(lock_id=_new_lock_id(), hospital_id=hospital_id,
                          created_at=hd.iso(now), expires_at=hd.iso(now + timedelta(seconds=LOCK_TTL_SECONDS)),
                          patient_ref=patient.name or patient.abha_id or "Anonymous",
                          patient_email=patient_email)
        hd.LOCKS[lock.lock_id] = lock
        sos = {"lock_id": lock.lock_id, "eta_min": eta_min, "triage": triage.model_dump(),
               "patient": {"name": patient.name, "age": patient.age, "sex": patient.sex},
               "abha_summary": abha_bundle(patient.abha_id) if patient.abha_id else None,
               "origin": {"lat": origin.lat, "lon": origin.lon},
               "expires_at": lock.expires_at, "severity_color": "RED"}
        delivered = await DASH.broadcast(hospital_id, "SOS_ALERT", sos)
        log.info("lock | created | lock_id=%s hospital=%s ttl=%s dashboards=%s",
                 lock.lock_id, hospital_id, LOCK_TTL_SECONDS, delivered)
        return {"lock_id": lock.lock_id, "hospital_id": hospital_id, "status": "HELD",
                "created_at": lock.created_at, "expires_at": lock.expires_at,
                "ttl_seconds": LOCK_TTL_SECONDS, "sos_delivered_to_dashboards": delivered,
                "release_token": _lock_release_token(lock.lock_id)}


def _lock_release_token(lock_id: str) -> str:
    """Capability token so a login-free patient can release only the lock they created."""
    key = hashlib.sha256(("lock-release:" + sec.AUTH_SECRET).encode()).digest()
    return hmac.new(key, lock_id.encode(), hashlib.sha256).hexdigest()[:32]


async def _finish_lock(lock_id: str, action: str) -> dict:
    async with STATE_LOCK:
        lock = hd.LOCKS.get(lock_id)
        if lock is None:
            raise ApiError(404, "NOT_FOUND", f"Unknown lock {lock_id}")
        now = hd.iso(hd.now_utc())
        if lock.status != "HELD":
            raise ApiError(409, "LOCK_CONFLICT", f"Lock already {lock.status}")
        if lock.expires_at <= now:
            lock.status = "EXPIRED"
            raise ApiError(410, "LOCK_EXPIRED", "Lock TTL elapsed")
        h = hd.get_hospital(lock.hospital_id)
        lock.status = "CONFIRMED" if action == "confirm" else "RELEASED"
        if action == "confirm":
            h.occupied_icu = min(h.total_icu, h.occupied_icu + 1)
        await DASH.broadcast(lock.hospital_id, "BED_LOCK_UPDATE",
                             {"lock_id": lock_id, "status": lock.status,
                              "free_icu_beds": hd.free_icu(h)})
        await DASH.broadcast(lock.hospital_id, "BED_STATE", _bed_state(h))
        log.info("lock | %s | lock_id=%s hospital=%s", action, lock_id, lock.hospital_id)
        return {"lock_id": lock_id, "hospital_id": lock.hospital_id, "status": lock.status,
                "created_at": lock.created_at, "expires_at": lock.expires_at,
                "free_icu_beds": hd.free_icu(h)}


# ------------------------------------------------------------------------ background tasks

async def _sweeper() -> None:  # §9.4: scan every 10 s, expire stale locks
    while True:
        await asyncio.sleep(10)
        try:
            async with STATE_LOCK:
                now = hd.iso(hd.now_utc())
                expired = [l for l in hd.LOCKS.values()
                           if l.status == "HELD" and l.expires_at <= now]
                for l in expired:
                    l.status = "EXPIRED"
                    h = hd.get_hospital(l.hospital_id)
                    if h:
                        await DASH.broadcast(l.hospital_id, "BED_LOCK_UPDATE",
                                             {"lock_id": l.lock_id, "status": "EXPIRED",
                                              "free_icu_beds": hd.free_icu(h)})
                        await DASH.broadcast(l.hospital_id, "BED_STATE", _bed_state(h))
                if expired:
                    log.info("lock | expired | count=%d ids=%s", len(expired),
                             [l.lock_id for l in expired])
        except Exception as exc:
            log.warning("sweeper | error | reason=%s", exc)


async def _sim_loop() -> None:  # §9.5 pt.5: 30 s deterministic tick
    i = 0
    while True:
        await asyncio.sleep(30)
        try:
            hd.sim_tick(i)
            for h in hd.hospitals():
                if DASH.count(h.hospital_id):
                    await DASH.broadcast(h.hospital_id, "BED_STATE", _bed_state(h))
            i += 1
        except Exception as exc:
            log.warning("sim | error | reason=%s", exc)


@asynccontextmanager
async def lifespan(app: FastAPI):
    clinic._seed()  # deterministic demo history (R-08): patients, visits, bills
    ses.init_db()  # shared session registry (idempotent)
    await amb.seed_demo_ambulances()
    tasks = [asyncio.create_task(_sweeper()), asyncio.create_task(_sim_loop())]
    log.info("app | started | version=%s ttl=%s ollama=%s", VERSION, LOCK_TTL_SECONDS,
             bool(OLLAMA_URL))
    yield
    for t in tasks:
        t.cancel()


# ----------------------------------------------------------------------------------- app

_public_docs = os.getenv("PRANA_ENV", "development") not in ("staging", "production")
app = FastAPI(title="Prana AI", version=VERSION, lifespan=lifespan,  # interactive docs only outside production
              docs_url="/docs" if _public_docs else None, redoc_url="/redoc" if _public_docs else None,
              openapi_url="/openapi.json" if _public_docs else None)
# CORS origins: must be explicitly configured. Production requires CORS_ORIGINS set.
# Development may use localhost defaults; wildcard ("*") is never allowed in production.
_cors_origins_str = os.getenv("CORS_ORIGINS", None)
if _cors_origins_str:
    _cors_origins = [o.strip() for o in _cors_origins_str.split(",") if o.strip()]
else:
    _prag_env = os.getenv("PRANA_ENV", "development")
    if _prag_env == "production":
        raise RuntimeError(
            "CORS_ORIGINS must be set in production environment. "
            "Set CORS_ORIGINS=https://your-frontend.com in your .env."
        )
    # Development default: explicit localhost origins, NOT wildcard "*".
    # Adjust these for your dev frontend origin as needed.
    _cors_origins = ["http://localhost:3000", "http://127.0.0.1:3000",
                     "http://localhost:5173", "http://127.0.0.1:5173"]

# Explicit origin list (never "*"), so credentials are safe to allow (refresh cookie on /api/v1/auth).
app.add_middleware(CORSMiddleware, allow_origins=_cors_origins, allow_methods=["*"],
                   allow_headers=["*"], allow_credentials=True)  # R-05 (amended)
install_error_handlers(app)
install_platform(app)  # v1 platform: /api/v1/* (PostgreSQL/PostGIS), see docs/ARCHITECTURE.md


@app.get("/api/health")  # §7.3
async def health():
    return {"status": "ok", "version": VERSION,
            "modules": {"triage": "llm" if await _ollama_available() else "rules",
                        "bed_predictor": mp.STATUS["method"], "vision": vc.method_hint()},
            "time": hd.iso(hd.now_utc())}


@app.get("/api/hospitals")
async def list_hospitals():
    return [hospital_snapshot(h) for h in hd.hospitals()]


@app.get("/api/hospitals/{hospital_id}")
async def get_hospital(hospital_id: str):
    h = hd.get_hospital(hospital_id)
    if h is None:
        raise ApiError(404, "NOT_FOUND", f"Unknown hospital {hospital_id}")
    return hospital_snapshot(h)


@app.post("/api/triage")  # §7.4
async def triage(req: TriageRequest):
    return await run_triage(req)


@app.post("/api/route")  # §7.5
async def route(req: RouteRequest):
    return score_hospitals(req.lat, req.lon, req.mode, req.esi_level,
                           req.required_infrastructure, req.max_results)


@app.post("/api/sos/dispatch", status_code=201)  # §7.6
async def sos_dispatch(req: DispatchRequest):
    return await _create_lock(req.hospital_id, req.patient, req.triage, req.origin,
                              req.eta_min, req.patient_email)


@app.post("/api/auth/login")
async def auth_login(request: Request, req: LoginRequest):
    ip = request.client.host if request.client else "unknown"
    for key, limit, window in (
        (f"login:ip:{ip}", rl.LOGIN_LIMIT, rl.LOGIN_WINDOW),
        (f"login:acct:{req.username}", rl.LOGIN_LIMIT, rl.LOGIN_WINDOW),
    ):
        allowed, retry_after = rl.limiter().check(key, limit, window)
        if not allowed:
            raise ApiError(429, "RATE_LIMITED", "Too many login attempts",
                           {"retry_after": retry_after})
    if notifier.turnstile_enforced():
        if not req.captcha_token or not notifier.verify_turnstile(req.captcha_token, ip):
            raise ApiError(422, "CAPTCHA_REQUIRED", "CAPTCHA verification required")
    try:
        out = staff_auth.login(req.username, req.password)
    except ValueError:
        log.warning("auth | login_failed | user=%s", req.username)
        raise ApiError(401, "UNAUTHORIZED", "Invalid username or password")
    log.info("auth | login | user=%s", req.username)
    return {"token": out["token"], "username": out["sub"],
            "display_name": out["session"]["display_name"], "expires_in": out["expires_in"]}


@app.get("/api/auth/me")
async def auth_me(creds: dict = Depends(require_staff)):
    acct = hd.STAFF_ACCOUNTS[creds["sub"]]
    return {"username": creds["sub"], "display_name": acct["display_name"],
            "expires_at": creds["exp"]}


# ------------------------------------------------- patient auth (email/phone + password)
# ponytail: no OTP/SMS yet; phone stored+validated (+91). Add OTP when SMS creds exist.
class PatientSignup(BaseModel):
    email: str
    password: str
    name: str
    phone: str
    age: int
    gender: str


class PatientLogin(BaseModel):
    identifier: Optional[str] = None
    email: Optional[str] = None  # compat
    password: str
    captcha_token: Optional[str] = None


@app.post("/api/patient/signup")
async def patient_signup(request: Request, req: PatientSignup):
    ip = request.client.host if request.client else "unknown"
    allowed, retry_after = rl.limiter().check(
        f"signup:ip:{ip}", rl.SIGNUP_LIMIT, rl.SIGNUP_WINDOW)
    if not allowed:
        raise ApiError(429, "RATE_LIMITED", "Too many signup attempts",
                       {"retry_after": retry_after})
    try:
        return pat.signup(req.email, req.password, req.name, req.phone, req.age, req.gender)
    except ValueError as exc:
        raise ApiError(400, "VALIDATION_ERROR", str(exc))


@app.post("/api/patient/login")
async def patient_login(request: Request, req: PatientLogin):
    ip = request.client.host if request.client else "unknown"
    ident = req.identifier or req.email or ""
    for key, limit, window in (
        (f"login:ip:{ip}", rl.LOGIN_LIMIT, rl.LOGIN_WINDOW),
        (f"login:acct:{ident}", rl.LOGIN_LIMIT, rl.LOGIN_WINDOW),
    ):
        allowed, retry_after = rl.limiter().check(key, limit, window)
        if not allowed:
            raise ApiError(429, "RATE_LIMITED", "Too many login attempts",
                           {"retry_after": retry_after})
    if notifier.turnstile_enforced():
        if not req.captcha_token or not notifier.verify_turnstile(req.captcha_token, ip):
            raise ApiError(422, "CAPTCHA_REQUIRED", "CAPTCHA verification required")
    try:
        return pat.login(ident, req.password)
    except ValueError as exc:
        raise ApiError(401, "UNAUTHORIZED", str(exc))


# ------------------------------------------------- email verification & password reset
class SendVerification(BaseModel):
    email: str


class VerifyEmail(BaseModel):
    email: str
    code: str


class ForgotPassword(BaseModel):
    email: str


class ResetPassword(BaseModel):
    code: str
    new_password: str


class SendOTP(BaseModel):
    phone: str


class VerifyOTP(BaseModel):
    phone: str
    code: str


@app.post("/api/auth/send-verification")
async def auth_send_verification(request: Request, req: SendVerification):
    ip = request.client.host if request.client else "unknown"
    email = (req.email or "").strip().lower()
    for key, limit, window in (
        (f"send-verification:ip:{ip}", rl.FORGOT_LIMIT, rl.FORGOT_WINDOW),
        (f"send-verification:acct:{email}", rl.FORGOT_LIMIT, rl.FORGOT_WINDOW),
    ):
        allowed, retry_after = rl.limiter().check(key, limit, window)
        if not allowed:
            raise ApiError(429, "RATE_LIMITED", "Too many verification attempts",
                           {"retry_after": retry_after})
    try:
        pat.send_email_verification(email)
    except ValueError as exc:
        raise ApiError(400, "VALIDATION_ERROR", str(exc))
    return {"sent": True}


@app.post("/api/auth/verify-email")
async def auth_verify_email(request: Request, req: VerifyEmail):
    ip = request.client.host if request.client else "unknown"
    email = (req.email or "").strip().lower()
    allowed, retry_after = rl.limiter().check(
        f"verify-email:ip:{ip}", rl.LOGIN_LIMIT, rl.LOGIN_WINDOW)
    if not allowed:
        raise ApiError(429, "RATE_LIMITED", "Too many verification attempts",
                       {"retry_after": retry_after})
    try:
        pat.verify_email(email, req.code)
    except ValueError as exc:
        raise ApiError(400, "VALIDATION_ERROR", str(exc))
    return {"verified": True}


@app.post("/api/auth/forgot-password")
async def auth_forgot_password(request: Request, req: ForgotPassword):
    ip = request.client.host if request.client else "unknown"
    email = (req.email or "").strip().lower()
    allowed, retry_after = rl.limiter().check(
        f"forgot-password:ip:{ip}", rl.FORGOT_LIMIT, rl.FORGOT_WINDOW)
    if not allowed:
        raise ApiError(429, "RATE_LIMITED", "Too many reset requests",
                       {"retry_after": retry_after})
    # Always returns success — never reveals whether an account exists.
    pat.request_password_reset(email)
    return {"sent": True}


@app.post("/api/auth/reset-password")
async def auth_reset_password(request: Request, req: ResetPassword):
    ip = request.client.host if request.client else "unknown"
    allowed, retry_after = rl.limiter().check(
        f"reset-password:ip:{ip}", rl.LOGIN_LIMIT, rl.LOGIN_WINDOW)
    if not allowed:
        raise ApiError(429, "RATE_LIMITED", "Too many reset attempts",
                       {"retry_after": retry_after})
    try:
        email = pat.consume_password_reset(req.code, req.new_password)
    except ValueError as exc:
        raise ApiError(400, "VALIDATION_ERROR", str(exc))
    log.info("auth | password_reset | user=%s", email)
    return {"reset": True}


# ------------------------------------------------- session revocation / logout
@app.post("/api/auth/logout")
async def auth_logout(creds: dict = Depends(require_staff_or_patient)):
    """Revoke the current session only."""
    jti = creds.get("jti")
    role = creds.get("role")
    sub = creds.get("sub")
    if jti:
        ses.revoke_session(jti)
    return {"revoked": True}


@app.post("/api/auth/logout-all")
async def auth_logout_all(creds: dict = Depends(require_staff_or_patient)):
    """Revoke every session for the authenticated identity, including current."""
    role = creds.get("role")
    sub = creds.get("sub")
    jti = creds.get("jti")
    count = ses.revoke_all(sub, role)
    return {"revoked": count, "note": "log in again on each device"}


@app.get("/api/auth/sessions")
async def auth_sessions_list(creds: dict = Depends(require_staff_or_patient)):
    """List active sessions for the 'logout from all devices' UI."""
    role = creds.get("role")
    sub = creds.get("sub")
    return {"sessions": ses.list_sessions(sub, role)}


# ------------------------------------------------- phone OTP
@app.post("/api/auth/send-otp")
async def auth_send_otp(request: Request, req: SendOTP):
    ip = request.client.host if request.client else "unknown"
    phone = (req.phone or "").strip()
    for key, limit, window in (
        (f"send-otp:ip:{ip}", rl.OTP_SEND_LIMIT, rl.OTP_SEND_WINDOW),
        (f"send-otp:phone:{phone}", rl.OTP_SEND_LIMIT, rl.OTP_SEND_WINDOW),
    ):
        allowed, retry_after = rl.limiter().check(key, limit, window)
        if not allowed:
            raise ApiError(429, "RATE_LIMITED", "Too many OTP requests",
                           {"retry_after": retry_after})
    try:
        pat.send_otp(phone)
    except ValueError as exc:
        raise ApiError(400, "VALIDATION_ERROR", str(exc))
    return {"sent": True}


@app.post("/api/auth/verify-otp")
async def auth_verify_otp(request: Request, req: VerifyOTP):
    ip = request.client.host if request.client else "unknown"
    phone = (req.phone or "").strip()
    for key, limit, window in (
        (f"verify-otp:ip:{ip}", rl.OTP_VERIFY_LIMIT, rl.OTP_VERIFY_WINDOW),
        (f"verify-otp:phone:{phone}", rl.OTP_VERIFY_LIMIT, rl.OTP_VERIFY_WINDOW),
    ):
        allowed, retry_after = rl.limiter().check(key, limit, window)
        if not allowed:
            raise ApiError(429, "RATE_LIMITED", "Too many OTP verification attempts",
                           {"retry_after": retry_after})
    try:
        pat.verify_otp(phone, req.code)
    except ValueError as exc:
        raise ApiError(400, "VALIDATION_ERROR", str(exc))
    return {"verified": True}


@app.get("/api/patient/me")
async def patient_me(token_data: dict = Depends(require_patient)):
    rec = pat.get_patient_by_email(token_data.get("sub", ""))
    if rec is None:
        raise ApiError(401, "UNAUTHORIZED", "Patient session invalid")
    return {**pat._public(rec), "expires_at": token_data.get("exp")}


@app.post("/api/locks/release-mine")
async def release_mine(creds: dict = Depends(require_patient)):
    """Release all active bed locks held by the logged-in patient (logout/switch)."""
    email = creds["sub"]
    now = hd.iso(hd.now_utc())
    released = []
    async with STATE_LOCK:
        for lock in hd.LOCKS.values():
            if lock.status == "HELD" and lock.expires_at > now \
                    and lock.patient_email == email:
                h = hd.get_hospital(lock.hospital_id)
                lock.status = "RELEASED"
                if h:
                    await DASH.broadcast(lock.hospital_id, "BED_LOCK_UPDATE",
                                         {"lock_id": lock.lock_id, "status": "RELEASED",
                                          "free_icu_beds": hd.free_icu(h)})
                    await DASH.broadcast(lock.hospital_id, "BED_STATE", _bed_state(h))
                released.append(lock.lock_id)
    return {"released": released}


@app.post("/api/locks/{lock_id}/confirm")
async def lock_confirm(lock_id: str, creds: dict = Depends(require_staff)):
    return await _finish_lock(lock_id, "confirm")


@app.post("/api/locks/{lock_id}/release")
async def lock_release(lock_id: str, request: Request):
    token = _token_from_request(request)
    lock = hd.LOCKS.get(lock_id)
    if lock is None:
        raise ApiError(404, "NOT_FOUND", f"Unknown lock {lock_id}")
    supplied = request.headers.get("x-lock-release-token", "")
    staff = _staff_identity(token) is not None
    patient = ses.verify_session(token, "patient") if token else None
    owner = bool(patient and lock.patient_email and patient.get("sub") == lock.patient_email)
    capability = bool(supplied) and hmac.compare_digest(supplied, _lock_release_token(lock_id))
    if not (staff or owner or capability):
        raise ApiError(401, "UNAUTHORIZED", "Only ER staff or the patient who requested this hold can release it")
    return await _finish_lock(lock_id, "release")


async def _list_locks_impl(hospital_id: Optional[str] = None):
    now = hd.iso(hd.now_utc())
    return [l.model_dump() for l in hd.LOCKS.values()
            if l.status == "HELD" and l.expires_at > now
            and (hospital_id is None or l.hospital_id == hospital_id)]


@app.get("/api/locks/active")
async def list_locks_active(hospital_id: Optional[str] = None, _staff: dict = Depends(require_staff)):
    return await _list_locks_impl(hospital_id)


@app.get("/api/locks")
async def list_locks(hospital_id: Optional[str] = None, creds: dict = Depends(require_staff)):
    return await _list_locks_impl(hospital_id)


@app.post("/api/opd/book")  # §7.8
async def opd_book(req: OpdRequest):
    if not hd.HOSPITALS:
        raise ApiError(404, "NO_CANDIDATE_HOSPITAL", "Hospital table is empty")
    ranked = score_hospitals(req.lat, req.lon, "GREEN", req.esi_level, [], 10)
    if not ranked["recommendations"]:
        raise ApiError(404, "NO_CANDIDATE_HOSPITAL", "No OPD facility reachable")
    h = hd.get_hospital(ranked["recommendations"][0]["hospital_id"])
    wait = math.ceil(h.opd_queue * h.avg_consult_min / max(1, h.opd_doctors))
    day = hd.now_utc().astimezone(IST).strftime("%y%m%d")
    key = (h.hospital_id, day)
    hd.OPD_SEQ[key] = hd.OPD_SEQ.get(key, 0) + 1
    token = f"OPD-{h.hospital_id.replace('-', '')}-{day}-{hd.OPD_SEQ[key]:03d}"
    queue_length = h.opd_queue
    h.opd_queue += 1  # this patient now joins the queue
    valid_until = hd.iso(hd.now_utc() + timedelta(hours=6))  # ASSUMPTION: 6-hour token validity
    log.info("opd | booked | hospital=%s token=%s wait=%s", h.hospital_id, token, wait)
    return {"mode": "GREEN",
            "facility": {"hospital_id": h.hospital_id, "name": h.name, "type": h.type,
                         "lat": h.lat, "lon": h.lon,
                         "distance_km": ranked["recommendations"][0]["distance_km"]},
            "queue_length": queue_length, "predicted_wait_min": wait, "token": token,
            "valid_until": valid_until}


@app.get("/api/predict/beds/{hospital_id}")  # §7.9
async def predict_beds(hospital_id: str):
    h = hd.get_hospital(hospital_id)
    if h is None:
        raise ApiError(404, "NOT_FOUND", f"Unknown hospital {hospital_id}")
    feats = bed_features(h)
    out = mp.predict_free_beds(feats)
    return {"hospital_id": hospital_id, "current_free_icu": hd.free_icu(h),
            "predicted_free_icu_60m": out["value"], "confidence_interval": out["ci"],
            "method": out["method"], "features_used": feats}


@app.post("/api/vision/crowd-count")  # §7.10 — ER staff only (browser-captured frames, R-03)
async def vision_crowd_count(req: VisionRequest, creds: dict = Depends(require_staff)):
    payload = req.image_base64
    if ";base64," in payload:
        payload = payload.split(";base64,", 1)[1]
    try:
        raw = base64.b64decode(payload, validate=True)
    except Exception:
        raise ApiError(400, "VALIDATION_ERROR", "image_base64 is not valid base64")
    if len(raw) > 5 * 1024 * 1024:
        raise ApiError(400, "VALIDATION_ERROR", "decoded image exceeds 5 MB")
    if not (raw.startswith(b"\xff\xd8\xff") or raw.startswith(b"\x89PNG\r\n\x1a\n")):
        raise ApiError(400, "VALIDATION_ERROR", "unsupported image type (JPEG/PNG only)")

    h = hd.get_hospital(req.hospital_id) if req.hospital_id else None
    hid = h.hospital_id if h else (req.hospital_id or "unknown")
    try:
        out = vc.estimate_crowd(raw, hid)
    except ValueError:
        raise ApiError(400, "VALIDATION_ERROR", "could not decode image bytes")
    doctors = h.er_doctors if h else 2
    wait = min(240, math.ceil(out["person_count"] * 7 / max(1, doctors)))  # §9.6
    if h:
        h.er_crowd, h.er_wait_min = out["person_count"], wait
        await DASH.broadcast(h.hospital_id, "CROWD_UPDATE",
                             {"person_count": out["person_count"], "er_wait_min": wait,
                              "method": out["method"]})
    annotated = None
    if out["annotated_jpeg"]:
        annotated = "data:image/jpeg;base64," + base64.b64encode(out["annotated_jpeg"]).decode()
    log.info("vision | counted | hospital=%s people=%s method=%s", hid,
             out["person_count"], out["method"])
    return {"hospital_id": hid, "person_count": out["person_count"],
            "estimated_er_wait_min": wait, "method": out["method"],
            "annotated_image_base64": annotated, "applied_to_hospital": h is not None}


@app.get("/api/abha/{abha_id}")  # §7.12
async def abha_summary(abha_id: str):
    return abha_bundle(abha_id)


# ------------------------------------------------- regular care / clinic (post-prototype)

class RegisterRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    phone: str = Field(..., min_length=10, max_length=15)
    age: Optional[int] = Field(None, ge=0, le=120)
    sex: Optional[str] = None
    abha_id: Optional[str] = None


class BookingRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    phone: str = Field(..., min_length=10, max_length=15)
    age: Optional[int] = Field(None, ge=0, le=120)
    sex: Optional[str] = None
    abha_id: Optional[str] = None
    hospital_id: str
    department: str
    date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    slot: str
    reason: str = Field("", max_length=200)


class CheckinRequest(BaseModel):
    appt_id: str


class CompleteVisitRequest(BaseModel):
    appt_id: str
    diagnosis: str = Field(..., min_length=1, max_length=200)
    notes: str = Field("", max_length=500)
    prescriptions: list[str] = Field(default_factory=list)
    follow_up_date: Optional[str] = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class PayRequest(BaseModel):
    method: Literal["cash", "upi", "card"]


def _clinic_error(exc: Exception) -> ApiError:
    code = {"KeyError": "NOT_FOUND", "PermissionError": "VALIDATION_ERROR"}.get(
        type(exc).__name__, "INTERNAL_ERROR")
    msg = str(exc.args[0]) if exc.args else str(exc)
    return ApiError(404 if code == "NOT_FOUND" else 422, code, msg)


@app.get("/api/clinic/meta")  # departments, slots, doctors, fees — drives the booking UI
async def clinic_meta():
    return {"departments": [{"name": d, "doctor": clinic.DOCTORS[d],
                             "consult_fee_inr": clinic.CONSULT_FEE[d]}
                            for d in clinic.DEPARTMENTS],
            "slots": clinic.SLOTS, "slot_capacity": clinic.SLOT_CAPACITY}


@app.get("/api/clinic/availability")  # ?hospital_id&department&date -> free count per slot
async def clinic_availability(hospital_id: str, department: str, date: str):
    return {"hospital_id": hospital_id, "department": department, "date": date,
            "free": clinic.slot_availability(hospital_id, department, date)}


@app.post("/api/clinic/appointments")  # patient-facing: registers/updates + books in one call
async def clinic_book(req: BookingRequest):
    try:
        p = clinic.register_patient(req.name, req.phone, req.age, req.sex, req.abha_id)
        appt = clinic.book_appointment(p.patient_id, req.hospital_id, req.department,
                                       req.date, req.slot, req.reason)
    except (KeyError, PermissionError) as exc:
        raise _clinic_error(exc)
    return {"appointment": appt.model_dump(), "patient": p.model_dump()}


@app.get("/api/clinic/appointments")  # staff: day sheet (?hospital_id&date) or patient list
async def clinic_appointments(hospital_id: Optional[str] = None, date: Optional[str] = None,
                              patient_id: Optional[str] = None):
    out = []
    for a in clinic.appointments(hospital_id,
                                 date or (_today_ist() if hospital_id else None), patient_id):
        d = a.model_dump()
        p = clinic.get_patient(a.patient_id)
        d["patient_name"] = p.name if p else a.patient_id
        d["patient_phone"] = p.phone if p else ""
        d["bill"] = next((b.model_dump() for b in clinic.bills(a.patient_id)
                          if b.appt_id == a.appt_id), None)
        out.append(d)
    return out


def _today_ist() -> str:
    return hd.now_utc().astimezone(IST).strftime("%Y-%m-%d")


@app.get("/api/clinic/reminders")  # staff: SMS-ready reminder texts for a day (default: tomorrow IST)
async def clinic_reminders(date: Optional[str] = None, creds: dict = Depends(require_staff)):
    return clinic.reminders(date)


@app.post("/api/clinic/appointments/checkin")  # staff: front-desk check-in
async def clinic_checkin(req: CheckinRequest, creds: dict = Depends(require_staff)):
    try:
        return clinic.check_in(req.appt_id).model_dump()
    except (KeyError, PermissionError) as exc:
        raise _clinic_error(exc)


@app.post("/api/clinic/visits/complete")  # staff: close encounter, auto-generate bill
async def clinic_complete(req: CompleteVisitRequest, creds: dict = Depends(require_staff)):
    try:
        appt, bill = clinic.complete_visit(req.appt_id, req.diagnosis, req.notes,
                                           [p for p in req.prescriptions if p.strip()],
                                           req.follow_up_date)
    except (KeyError, PermissionError) as exc:
        raise _clinic_error(exc)
    return {"appointment": appt.model_dump(), "bill": bill.model_dump()}


@app.get("/api/clinic/bills")  # staff: all bills; patients use their token-less record view
async def clinic_bills(patient_id: Optional[str] = None,
                       creds: dict = Depends(require_staff)):
    return [b.model_dump() for b in clinic.bills(patient_id)]


@app.post("/api/clinic/bills/{bill_id}/pay")  # staff: collect payment
async def clinic_pay(bill_id: str, req: PayRequest, creds: dict = Depends(require_staff)):
    try:
        return clinic.pay_bill(bill_id, req.method).model_dump()
    except (KeyError, PermissionError) as exc:
        raise _clinic_error(exc)


@app.get("/api/clinic/patients")  # staff: search registry
async def clinic_patients(q: Optional[str] = None, creds: dict = Depends(require_staff)):
    return [p.model_dump() for p in clinic.find_patients(q or "")]


@app.get("/api/clinic/patients/{patient_id}")  # full record: demographics + visits + bills
async def clinic_patient_record(patient_id: str, creds: dict = Depends(require_staff)):
    try:
        return clinic.patient_record(patient_id)
    except KeyError as exc:
        raise _clinic_error(exc)


@app.get("/api/clinic/records/{phone}")  # patient self-service: no login, lookup by phone
async def clinic_records_by_phone(phone: str):
    p = clinic.patient_by_phone(phone.strip())
    if p is None:
        raise ApiError(404, "NOT_FOUND", "No patient registered with this phone number")
    appts = clinic.appointments(patient_id=p.patient_id)
    return {"patient": p.model_dump(),
            "appointments": [{"appt_id": a.appt_id, "hospital_id": a.hospital_id,
                              "hospital": hd.get_hospital(a.hospital_id).name,
                              "department": a.department, "doctor": a.doctor,
                              "date": a.date, "slot": a.slot, "status": a.status,
                              "reason": a.reason}
                             for a in appts],
"bills": [{"bill_id": b.bill_id, "appt_id": b.appt_id, "items": b.items,
                      "total_inr": b.total_inr, "status": b.status,
                      "payment": b.payment}
                     for b in clinic.bills(patient_id=p.patient_id)]}


# ------------------------------------------------- Phase 2: Core Differentiators

# --- Gemini Conversational Triage ---
class TriageChatStart(BaseModel):
    session_id: str
    initial_text: str = ""
    language: str = "en-IN"


class TriageChatMessage(BaseModel):
    session_id: str
    message: str
    age: Optional[int] = None
    vitals: Optional[dict] = None
    language: str = "en-IN"


@app.post("/api/triage/chat/start")
async def triage_chat_start(req: TriageChatStart):
    state = await gt.start_conversation(req.session_id, req.initial_text, req.language)
    # If initial text provided, process it immediately
    if req.initial_text:
        return await gt.process_message(req.session_id, req.initial_text, None, None, req.language)
    return {"response": "Hello! I'm here to help assess the emergency. What's happening?", 
            "completed": False, "question_count": 0}


@app.post("/api/triage/chat/message")
async def triage_chat_message(req: TriageChatMessage):
    return await gt.process_message(req.session_id, req.message, req.age, req.vitals, req.language)


@app.get("/api/triage/chat/{session_id}")
async def triage_chat_state(session_id: str):
    state = gt.get_conversation_state(session_id)
    if not state:
        raise ApiError(404, "NOT_FOUND", "Conversation not found")
    return state.model_dump()


@app.delete("/api/triage/chat/{session_id}")
async def triage_chat_end(session_id: str):
    gt.clear_conversation(session_id)
    return {"status": "cleared"}


# --- Family Emergency Circle ---
class CircleCreate(BaseModel):
    owner_phone: str
    name: str = ""
    relation: str = "Self"


class CircleMemberAdd(BaseModel):
    phone: str
    name: str
    relation: str


class CircleHealthUpdate(BaseModel):
    conditions: list[str] = []
    allergies: list[str] = []
    medications: list[str] = []
    blood_group: Optional[str] = None
    emergency_notes: str = ""


class SOSTrigger(BaseModel):
    circle_id: str
    triggered_by: str
    location: dict  # {lat, lon}
    triage_text: str = ""
    age: Optional[int] = None
    vitals: Optional[dict] = None


@app.post("/api/circle/create")
async def circle_create(req: CircleCreate):
    circle = await fc.create_circle(req.owner_phone, req.name, req.relation)
    return circle.model_dump()


@app.get("/api/circle/{circle_id}")
async def circle_get(circle_id: str):
    circle = fc.get_circle(circle_id)
    if not circle:
        raise ApiError(404, "NOT_FOUND", "Circle not found")
    return circle.model_dump()


@app.get("/api/circle/by-phone/{phone}")
async def circle_by_phone(phone: str):
    circle = fc.get_circle_by_phone(phone)
    if not circle:
        raise ApiError(404, "NOT_FOUND", "No circle found for this phone")
    return circle.model_dump()


@app.post("/api/circle/{circle_id}/member")
async def circle_add_member(circle_id: str, member: CircleMemberAdd, phone: str):
    circle = await fc.add_member(circle_id, fc.CircleMember(**member.model_dump()), phone)
    return circle.model_dump()


@app.delete("/api/circle/{circle_id}/member/{phone}")
async def circle_remove_member(circle_id: str, phone: str, requester_phone: str):
    circle = await fc.remove_member(circle_id, phone, requester_phone)
    return circle.model_dump()


@app.put("/api/circle/{circle_id}/health")
async def circle_update_health(circle_id: str, profile: CircleHealthUpdate, phone: str):
    circle = await fc.update_health_profile(circle_id, fc.HealthProfile(**profile.model_dump()), phone)
    return circle.model_dump()


@app.post("/api/circle/{circle_id}/token")
async def circle_get_token(circle_id: str, phone: str):
    token = await fc.get_circle_token(circle_id, phone)
    return {"token": token}


@app.post("/api/circle/sos")
async def circle_trigger_sos(req: SOSTrigger):
    event = await fc.trigger_sos(req.circle_id, req.triggered_by, req.location,
                                 req.triage_text, req.age, req.vitals)
    return event.model_dump()


@app.get("/api/circle/{circle_id}/sos")
async def circle_list_sos(circle_id: str):
    events = fc.get_circle_sos_events(circle_id)
    return [e.model_dump() for e in events]


@app.post("/api/circle/sos/{event_id}/resolve")
async def circle_resolve_sos(event_id: str, resolved_by: str):
    event = await fc.resolve_sos(event_id, resolved_by)
    return event.model_dump()


@app.websocket("/ws/circle/{circle_id}")
async def circle_ws(ws: WebSocket, circle_id: str):
    await fc.sos_websocket(ws, circle_id, ws.query_params.get("token", ""))


# --- OSRM Road Routing ---
@app.get("/api/route/road")
async def route_road(origin_lat: float, origin_lon: float, dest_lat: float, dest_lon: float, gradient: float = 0):
    return await orr.get_road_route(origin_lat, origin_lon, dest_lat, dest_lon, gradient)


@app.post("/api/route/road/matrix")
async def route_road_matrix(origins: list[list[float]], destinations: list[list[float]]):
    return await orr.get_route_matrix([tuple(o) for o in origins], [tuple(d) for d in destinations])


@app.get("/api/route/osrm/health")
async def osrm_health():
    healthy = await orr.check_osrm_health()
    return {"osrm_url": orr.OSRM_URL, "healthy": healthy}


# --- Ambulance Tracking ---
class AmbulanceRegister(BaseModel):
    call_sign: str
    type: str = "BLS"
    hospital_id: Optional[str] = None
    lat: float = 32.9910
    lon: float = 74.9320


class AmbulanceLocation(BaseModel):
    lat: float
    lon: float
    heading: Optional[float] = None
    speed_kmh: float = 0


class AmbulanceDispatch(BaseModel):
    unit_id: str
    hospital_id: str
    origin: dict
    destination: dict
    patient_info: dict
    triage: dict
    eta_min: float


@app.post("/api/ambulance/register")
async def ambulance_register(req: AmbulanceRegister, creds: dict = Depends(require_staff)):
    unit = await amb.register_ambulance(req.call_sign, req.type, req.hospital_id, req.lat, req.lon)
    return unit.model_dump()


@app.post("/api/ambulance/{unit_id}/location")
async def ambulance_location(unit_id: str, loc: AmbulanceLocation):
    unit = await amb.update_location(unit_id, loc.lat, loc.lon, loc.heading, loc.speed_kmh)
    return unit.model_dump()


@app.post("/api/ambulance/dispatch")
async def ambulance_dispatch(req: AmbulanceDispatch, creds: dict = Depends(require_staff)):
    mission = await amb.dispatch_ambulance(req.unit_id, req.hospital_id, req.origin, req.destination,
                                           req.patient_info, req.triage, req.eta_min)
    return mission.model_dump()


@app.post("/api/ambulance/mission/{mission_id}/complete")
async def ambulance_complete(mission_id: str, creds: dict = Depends(require_staff)):
    mission = await amb.complete_mission(mission_id)
    return mission.model_dump()


@app.post("/api/ambulance/mission/{mission_id}/cancel")
async def ambulance_cancel(mission_id: str, creds: dict = Depends(require_staff)):
    mission = await amb.cancel_mission(mission_id)
    return mission.model_dump()


# NOTE: literal routes must precede the /{unit_id} catch-all (FastAPI matches in order).
@app.get("/api/ambulance")
async def ambulance_list(hospital_id: Optional[str] = None, status: Optional[str] = None):
    return [u.model_dump() for u in amb.list_ambulances(hospital_id, status)]


@app.get("/api/ambulance/missions")
async def ambulance_missions(hospital_id: Optional[str] = None):
    return [m.model_dump() for m in amb.get_active_missions(hospital_id)]


@app.get("/api/ambulance/{unit_id}")
async def ambulance_get(unit_id: str):
    unit = amb.get_ambulance(unit_id)
    if not unit:
        raise ApiError(404, "NOT_FOUND", "Ambulance not found")
    return unit.model_dump()


@app.websocket("/ws/ambulance/{hospital_id}")
async def ambulance_ws(ws: WebSocket, hospital_id: str):
    await amb.ambulance_websocket(ws, hospital_id, ws.query_params.get("token", ""))


# Original hospital WebSocket endpoint


@app.websocket("/ws/hospital/{hospital_id}")  # §7.13 — live telemetry & bed soft-locks stream
async def hospital_ws(ws: WebSocket, hospital_id: str):
    h = hd.get_hospital(hospital_id)
    if h is None:
        await ws.close(code=4404)
        return
    tok = ws.query_params.get("token", "")
    if not tok or _staff_identity(tok) is None:  # SOS payloads include ABHA summaries: staff only
        await ws.close(code=4401)
        return
    await ws.accept()
    DASH.connect(hospital_id, ws)
    now = hd.iso(hd.now_utc())
    active = [l.model_dump() for l in hd.LOCKS.values()
              if l.hospital_id == hospital_id and l.status == "HELD" and l.expires_at > now]
    await ws.send_json({"event": "CONNECTED", "hospital_id": hospital_id,
                        "state": {"hospital": hospital_snapshot(h), "locks": active}})
    try:
        while True:
            msg = await ws.receive_text()
            try:
                if json.loads(msg).get("type") == "ping":
                    await ws.send_json({"event": "PONG"})
            except (ValueError, AttributeError):
                pass  # client messages other than ping are ignored (§7.13)
    except WebSocketDisconnect:
        pass
    finally:
        DASH.disconnect(hospital_id, ws)
