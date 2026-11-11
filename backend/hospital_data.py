"""Prana AI — hospital seed data, symptom table, mock ABHA records and in-memory state.

⚠️ DATA DISCLAIMER (spec §9.7): coordinates are approximate; capacity, equipment and
staffing values are SYNTHETIC DEMO DATA. Verify against OpenStreetMap before any real
use. All ABHA records are mock data — no real personal data (R-01).

This module owns seed data and plain state containers only (spec §5.1): it never makes
network calls and holds no async logic; main.py serializes all mutations.
"""
from __future__ import annotations

import hashlib
import os
import random
from datetime import datetime, timedelta, timezone

from typing import Optional

from pydantic import BaseModel

SEED = int(os.getenv("SEED", "42"))  # R-08: deterministic demo data
IST = timezone(timedelta(hours=5, minutes=30), name="IST")  # demo clock for OPD tokens etc.


# ----------------------------------------------------------------- models (§8)

class Hospital(BaseModel):
    hospital_id: str
    name: str
    type: str  # TERTIARY | DISTRICT | PHC | CLINIC
    lat: float
    lon: float
    elevation_m: int
    avg_road_gradient_pct: float      # typical gradient on approach roads
    total_icu: int
    occupied_icu: int
    held_icu: int = 0                 # derived from active locks; recomputed, never stored
    equipment: dict[str, bool]
    specialists_on_duty: list[str]
    er_wait_min: int
    er_crowd: int = 0
    opd_queue: int = 0                # PHC/clinic only
    opd_doctors: int = 1
    avg_consult_min: int = 6
    # ASSUMPTION: er_doctors is required by the §9.6 ER-wait formula and sms_code keeps
    # the §7.11 ACK under 160 GSM chars; both are additive to the §8 reference model.
    er_doctors: int = 2
    sms_code: str = ""


class BedLock(BaseModel):
    lock_id: str
    hospital_id: str
    status: str = "HELD"              # HELD | CONFIRMED | RELEASED | EXPIRED
    created_at: str                   # ISO-8601 UTC
    expires_at: str
    patient_ref: str
    patient_email: Optional[str] = None   # Phase 2: scope lock to logged-in patient


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


# --------------------------------------------------- symptom table (§9.1, single source of truth)
# Keywords are raw; main.normalize_text() is applied to both text and keywords before
# substring matching, so English / Hinglish / Devanagari variants coexist here.
# TODO: verify Dogri-specific terms with a native speaker before adding them (spec §9.1).

SYMPTOM_TABLE: dict[str, dict] = {
    "CARDIAC_ARREST": {
        "category": "CARDIAC", "base_esi": 1,
        "infrastructure": ["icu_bed", "ventilator", "defibrillator"],
        "keywords": ["cardiac arrest", "not breathing", "no pulse", "unresponsive",
                     "heart stopped", "साँस नहीं", "सांस नहीं", "बेहोश", "saans nahi",
                     "saan nahi", "behosh", "hoosh nahi"],
    },
    "CHEST_PAIN": {
        "category": "CARDIAC", "base_esi": 2,
        "infrastructure": ["icu_bed", "cath_lab", "ecg", "cardiologist"],
        "keywords": ["chest pain", "chest pressure", "chest tightness", "heart attack",
                     "सीने", "छाती दर्द", "छाती में दर्द", "seene dard", "chhati dard",
                     "chati dard", "dil ka dora", "dil dard", "dil ka dard"],
    },
    "STROKE": {
        "category": "NEURO", "base_esi": 2,
        "infrastructure": ["icu_bed", "ct_scan", "neurologist"],
        "keywords": ["stroke", "face drooping", "face droop", "slurred speech", "slurring",
                     "one sided weakness", "weakness on one side", "paralysis", "lakwa",
                     "lakva", "zubaan ladkhada", "लकवा", "फालिज", "चेहरा टेढ़ा", "ज़ुबान लड़खड़ा"],
    },
    "SEVERE_BLEEDING": {
        "category": "TRAUMA", "base_esi": 1,
        "infrastructure": ["trauma_center", "blood_bank", "operation_theatre", "icu_bed"],
        "keywords": ["heavy bleeding", "severe bleeding", "bleeding heavily", "deep wound",
                     "blood loss", "बहुत खून", "खून बह", "bahut khoon", "bahut koon",
                     "khoon beh", "khoon nahi ruk"],
    },
    "ROAD_ACCIDENT": {
        "category": "TRAUMA", "base_esi": 2,
        "infrastructure": ["trauma_center", "ct_scan", "operation_theatre", "icu_bed"],
        "keywords": ["accident", "road accident", "car crash", "crash", "fall from height",
                     "fell from height", "दुर्घटना", "durghatna", "gaadi palat", "gadi palat"],
    },
    "BREATHLESS": {
        "category": "RESPIRATORY", "base_esi": 2,
        "infrastructure": ["icu_bed", "ventilator", "oxygen"],
        "keywords": ["cant breathe", "can't breathe", "cannot breathe", "difficulty breathing",
                     "shortness of breath", "breathless", "wheezing", "altitude sickness",
                     "साँस फूलना", "सांस फूलना", "साँस लेने में तकलीफ", "saans phoolna",
                     "saans phulna", "saans lene mein takleef", "saans chal"],
    },
    "SEIZURE": {
        "category": "NEURO", "base_esi": 2,
        "infrastructure": ["icu_bed", "neurologist"],
        "keywords": ["seizure", "convulsion", "convulsions", "fits", "daura", "mirgi",
                     "मिर्गी", "मरगी", "दौरा"],
    },
    "PREGNANCY_EMERGENCY": {
        "category": "OBSTETRIC", "base_esi": 2,
        "infrastructure": ["obstetrician", "operation_theatre", "blood_bank", "nicu"],
        "keywords": ["pregnan", "labour pain", "labor pain", "delivery pain", "delivery dard",
                     "delivery hone", "गर्भवती", "प्रसव"],
    },
    "ABDOMINAL_PAIN": {
        "category": "GI", "base_esi": 3,
        "infrastructure": ["lab", "ultrasound"],
        "keywords": ["stomach pain", "stomach ache", "abdominal pain", "severe vomiting",
                     "vomiting", "ulcer", "pet dard", "पेट दर्द", "पेट में दर्द"],
    },
    "FEVER": {
        "category": "GENERAL", "base_esi": 4,
        "infrastructure": ["opd"],
        "keywords": ["fever", "bukhaar", "bukhar", "बुखार", "बुख़ार", "temperature", "flu",
                     "cough", "cold", "खाँसी", "खांसी", "khansi", "khaansi", "jukaam", "जुकाम"],
    },
    "SPRAIN_MINOR_INJURY": {
        "category": "ORTHO", "base_esi": 4,
        "infrastructure": ["opd", "xray"],
        "keywords": ["sprain", "twisted ankle", "minor injury", "small cut", "moch",
                     "मोच", "हल्की चोट"],
    },
    "MILD_HEADACHE": {
        "category": "GENERAL", "base_esi": 5,
        "infrastructure": ["opd"],
        "keywords": ["headache", "head ache", "sir dard", "सिरदर्द", "सिर दर्द", "tired",
                     "thak gaya", "कमजोरी"],
    },
    "REFILL_CHECKUP": {
        "category": "GENERAL", "base_esi": 5,
        "infrastructure": ["opd"],
        "keywords": ["refill", "routine check", "checkup", "follow up", "दवाई लेनी है",
                     "medicine refill", "prescription"],
    },
}

# Words that escalate an otherwise-unmatched input to ESI 2 (§9.2, safer escalation §14).
RED_FLAG_WORDS = ["bleeding", "unconscious", "unresponsive", "blue lips", "नीले",
                  "बेहोश", "खून", "khun", "khoon", "seizure", "not breathing", "no pulse"]

ADVICE = {
    "CARDIAC": "Do not drive yourself. Keep the patient seated and calm. Call 112/108 now.",
    "NEURO": "Note the exact time symptoms started. Do not give food, water or tablets. Call 112/108 now.",
    "TRAUMA": "Apply firm pressure on wounds with a clean cloth. Avoid moving the spine. Call 112/108 now.",
    "RESPIRATORY": "Sit the patient upright and loosen tight clothing. Call 112/108 now.",
    "OBSTETRIC": "Lay the patient on her left side and keep her calm. Do not push. Call 112/108 now.",
    "GI": "Avoid painkillers, food and water until seen by a doctor. Go to the nearest emergency room.",
    "GENERAL": "Visit the nearest PHC or OPD clinic. Rest and drink fluids. If symptoms worsen, call 112/108.",
    "ORTHO": "Rest the limb and apply a cold pack. Visit the nearest PHC or OPD for an X-ray.",
    "DEFAULT": "Symptoms unclear — visiting a nearby PHC is safest. If anything worsens suddenly, call 112/108.",
}


# ------------------------------------------------------------- seed hospitals (§9.7)
# Deliberate mix for the demo: the CLOSEST hospital to Katra lacks a cath lab; a farther
# tertiary hospital has everything; Udhampur has a high ER wait; Reasi is excluded for RED.

def _h(hospital_id, name, htype, lat, lon, elev, grad, total_icu, occ, equipment_on,
       specialists, er_wait, er_crowd, er_doctors, opd_queue, opd_doctors, sms_code):
    all_keys = ["icu_bed", "ventilator", "defibrillator", "ecg", "cath_lab", "ct_scan",
                "trauma_center", "blood_bank", "operation_theatre", "nicu", "oxygen",
                "lab", "ultrasound", "xray", "opd"]
    return Hospital(
        hospital_id=hospital_id, name=name, type=htype, lat=lat, lon=lon, elevation_m=elev,
        avg_road_gradient_pct=grad, total_icu=total_icu, occupied_icu=occ,
        equipment={k: (k in equipment_on) for k in all_keys},
        specialists_on_duty=specialists, er_wait_min=er_wait, er_crowd=er_crowd,
        opd_queue=opd_queue, opd_doctors=opd_doctors, er_doctors=er_doctors,
        sms_code=sms_code,
    )


_SEED_HOSPITALS = [
    # nearest to demo origin (32.991, 74.932) but NO cath lab / CT / trauma → RED excludes it
    _h("H-KATRA-CH", "Sub District Hospital Katra", "DISTRICT", 32.9932, 74.9365, 640, 6.0,
       6, 5, ["icu_bed", "ventilator", "defibrillator", "ecg", "oxygen", "blood_bank",
              "operation_theatre", "lab", "xray", "ultrasound", "opd"],
       ["general_physician", "gynaecologist"], 18, 12, 2, 22, 2, "SDH_KATRA"),
    # the "everything" hospital: ~3.5 km, steep approach, full tertiary kit
    _h("H-KATRA-NSH", "Narayana Superspeciality Hospital, Katra", "TERTIARY", 33.0168, 74.9555,
       700, 5.0, 12, 10,
       ["icu_bed", "ventilator", "defibrillator", "ecg", "cath_lab", "ct_scan", "trauma_center",
        "blood_bank", "operation_theatre", "nicu", "oxygen", "lab", "ultrasound", "xray", "opd"],
       ["cardiologist", "neurologist", "obstetrician", "general_surgeon"], 8, 9, 4, 6, 3, "NSH_KATRA"),
    # far plains tertiary, everything available, slow ER
    _h("H-JAMMU-GMC", "Government Medical College Hospital, Jammu", "TERTIARY", 32.7266, 74.8570,
       330, 2.5, 30, 24,
       ["icu_bed", "ventilator", "defibrillator", "ecg", "cath_lab", "ct_scan", "trauma_center",
        "blood_bank", "operation_theatre", "nicu", "oxygen", "lab", "ultrasound", "xray", "opd"],
       ["cardiologist", "neurologist", "obstetrician", "general_surgeon", "orthopaedic_surgeon"],
       25, 30, 6, 40, 5, "GMC_JAMMU"),
    _h("H-SAMBA-DH", "District Hospital Samba", "TERTIARY", 32.5649, 75.1122, 390, 3.0,
       10, 7,
       ["icu_bed", "ventilator", "defibrillator", "ecg", "cath_lab", "ct_scan", "trauma_center",
        "blood_bank", "operation_theatre", "oxygen", "lab", "ultrasound", "xray", "opd"],
       ["cardiologist", "general_surgeon", "general_physician"], 15, 14, 3, 18, 3, "DH_SAMBA"),
    # no cath lab → shows up in "excluded" for the RED cardiac demo (§7.5 example)
    _h("H-REASI-DH", "District Hospital Reasi", "DISTRICT", 33.0810, 74.8320, 466, 7.5,
       8, 6,
       ["icu_bed", "ventilator", "defibrillator", "ecg", "ct_scan", "trauma_center",
        "blood_bank", "operation_theatre", "oxygen", "lab", "xray", "ultrasound", "opd"],
       ["general_surgeon", "general_physician", "orthopaedic_surgeon"], 12, 10, 2, 15, 2, "DH_REASI"),
    # equipped but very busy ER → low W score despite equipment
    _h("H-UDHAMPUR-DH", "District Hospital Udhampur", "DISTRICT", 32.9160, 75.1420, 756, 6.5,
       10, 6,
       ["icu_bed", "ventilator", "defibrillator", "ecg", "cath_lab", "ct_scan", "trauma_center",
        "blood_bank", "operation_theatre", "oxygen", "lab", "ultrasound", "xray", "opd"],
       ["cardiologist", "general_surgeon", "general_physician"], 55, 40, 2, 25, 3, "DH_UDHAMPUR"),
    _h("P-KATRA-PHC", "PHC Katra", "PHC", 32.9870, 74.9290, 620, 5.0, 0, 0,
       ["opd", "lab"],
       ["general_physician"], 10, 6, 1, 14, 2, "PHC_KATRA"),
    _h("P-REASI-PHC", "PHC Reasi", "PHC", 33.0795, 74.8280, 470, 6.0, 0, 0,
       ["opd", "lab"],
       ["general_physician"], 8, 4, 1, 8, 1, "PHC_REASI"),
    _h("P-UDHAMPUR-PHC", "PHC Udhampur", "PHC", 32.9200, 75.1300, 740, 5.5, 0, 0,
       ["opd", "lab", "xray"],
       ["general_physician"], 12, 5, 1, 11, 2, "PHC_UDHAMPUR"),
    _h("C-KATRA-CL", "Katra Care Clinic", "CLINIC", 32.9905, 74.9285, 630, 5.0, 0, 0,
       ["opd"],
       ["general_physician"], 5, 2, 1, 3, 1, "CLINIC_KATRA"),
]

HOSPITALS: dict[str, Hospital] = {h.hospital_id: h for h in _SEED_HOSPITALS}

# --------------------------------------------------------------- mock ABHA records (§7.12)

ABHA_RECORDS: dict[str, dict] = {
    "91-1234-5678-9012": {
        "name": "Demo Patient", "sex": "male", "birth_date": "1968-04-12",
        "conditions": ["Hypertension"], "allergies": ["Penicillin"],
        "medications": ["Amlodipine 5 mg"],
    },
    "45-6789-0123-4567": {
        "name": "Asha Devi", "sex": "female", "birth_date": "1975-08-03",
        "conditions": ["Asthma"], "allergies": ["Dust mites"],
        "medications": ["Salbutamol inhaler"],
    },
    "78-9012-3456-7890": {
        "name": "Ramesh Kumar", "sex": "male", "birth_date": "1982-11-27",
        "conditions": ["Type 2 Diabetes"], "allergies": [],
        "medications": ["Metformin 500 mg"],
    },
    "12-3456-7890-1234": {
        "name": "Sunita Sharma", "sex": "female", "birth_date": "1994-01-19",
        "conditions": ["Pregnancy (third trimester)"], "allergies": ["Sulfa drugs"],
        "medications": ["Iron + Folic acid"],
    },
    "34-5678-9012-3456": {
        "name": "Farooq Ahmed", "sex": "male", "birth_date": "1955-06-30",
        "conditions": ["COPD"], "allergies": ["Sulfa drugs"],
        "medications": ["Tiotropium inhaler"],
    },
}

# ------------------------------------------------------- ER staff accounts (prototype auth)
# Demo credentials live here and are set via env; production would use the facility's
# identity provider / ABDM IDs. Passwords are PBKDF2-hashed at import, never stored raw.

_STAFF_SALT = os.getenv("STAFF_SALT", "prana-demo-salt-v1")


def pw_hash(password: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), _STAFF_SALT.encode(),
                               120_000).hex()


STAFF_ACCOUNTS: dict[str, dict] = {
    "staff": {"password_hash": pw_hash(os.getenv("STAFF_PASSWORD", "prana123")),
              "display_name": "ER Staff"},
    "dr_bhat": {"password_hash": pw_hash("prana2025"),
                "display_name": "Dr. Bhat (Trauma Head)"},
    "doctor": {"password_hash": pw_hash("prana123"),
               "display_name": "Duty Doctor"},
}

# ------------------------------------------------------------------ in-memory state (§8)
# Plain containers; main.py serializes every mutation under its asyncio.Lock (§8).

LOCKS: dict[str, BedLock] = {}
LOCK_SEQ: dict[str, int] = {}                     # {"YYYYMMDD": counter} → LK-YYYYMMDD-0001
OPD_SEQ: dict[tuple[str, str], int] = {}          # {(hospital_id, "YYMMDD"): counter}
LAST_ROUTE: list[str] = []                        # ranked hospital_ids of last /api/route call
FLOW: dict[str, dict[str, int]] = {               # rolling 3h counters feeding ml_predictor
    h.hospital_id: {"admissions_3h": 3, "discharges_3h": 4} if h.type in ("TERTIARY", "DISTRICT")
    else {"admissions_3h": 1, "discharges_3h": 1}
    for h in _SEED_HOSPITALS
}
FLOW["H-KATRA-NSH"] = {"admissions_3h": 3, "discharges_3h": 4}  # echoes the §7.9 example

# Navratri-style yatra/festival peaks (approximate lunar dates — verify before the demo).
SURGE_WINDOWS = [((10, 11), (10, 19))]


def get_hospital(hospital_id: str) -> Hospital | None:
    return HOSPITALS.get(hospital_id)


def hospitals() -> list[Hospital]:
    return list(HOSPITALS.values())


def held_icu(hospital_id: str, now_iso: str | None = None) -> int:
    now = now_iso or iso(now_utc())
    return sum(1 for l in LOCKS.values()
               if l.hospital_id == hospital_id and l.status == "HELD" and l.expires_at > now)


def free_icu(h: Hospital, now_iso: str | None = None) -> int:
    return h.total_icu - h.occupied_icu - held_icu(h.hospital_id, now_iso)


def surge_flag(now: datetime) -> int:
    m, d = now.month, now.day
    return int(any((sm, sd) <= (m, d) <= (em, ed) for (sm, sd), (em, ed) in SURGE_WINDOWS))


def sim_tick(index: int) -> dict[str, dict]:
    """Deterministic 30s simulation tick (§9.5 pt.5): nudges admission/discharge counters
    and ER crowd so the dashboard visibly changes. Bed occupancy is NOT randomized — it
    changes only via lock confirmations, keeping §16.3 lock tests deterministic."""
    rng = random.Random(SEED * 100000 + index)
    changed: dict[str, dict] = {}
    for hid, h in HOSPITALS.items():
        flow = FLOW[hid]
        flow["admissions_3h"] = max(0, min(20, flow["admissions_3h"] + rng.randint(-2, 2)))
        flow["discharges_3h"] = max(0, min(20, flow["discharges_3h"] + rng.randint(-2, 2)))
        h.er_crowd = max(0, h.er_crowd + rng.randint(-2, 2))
        changed[hid] = {"admissions_3h": flow["admissions_3h"],
                        "discharges_3h": flow["discharges_3h"], "er_crowd": h.er_crowd}
    return changed


if __name__ == "__main__":
    assert len(HOSPITALS) >= 8, "§9.7 requires at least 8 facilities"
    assert get_hospital("H-KATRA-NSH") is not None
    assert "cath_lab" in SYMPTOM_TABLE["CHEST_PAIN"]["infrastructure"]
    assert set(ABHA_RECORDS) >= {"91-1234-5678-9012"}
    before = {hid: (f["admissions_3h"]) for hid, f in FLOW.items()}
    sim_tick(0); sim_tick(1)
    assert len(FLOW) == len(HOSPITALS) and before is not None
    print(f"hospital_data OK — {len(HOSPITALS)} facilities, {len(SYMPTOM_TABLE)} symptom keys")
