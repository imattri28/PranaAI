"""Deterministic facility profiles shared by the seeder and the live simulator.

Everything here is derived from the facility key with a seeded RNG, so the seeder and the simulator agree on each
hospital's size, services, departments, usual occupancy and duty roster without storing extra columns.
"""

from __future__ import annotations

import hashlib
import json
import math
import random
import re
from datetime import date, datetime, time, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any

from ..triage import engines
from .catalogue import FACILITIES, Facility
from .intake_corpus import INTAKES

IST = timezone(timedelta(hours=5, minutes=30))
SHOWCASE = frozenset({"tims", "cims"})  # the hospitals a presenter signs in to; the simulator leaves them more to do


def rng_for(*parts: Any) -> random.Random:
    digest = hashlib.sha256("|".join(map(str, parts)).encode()).digest()
    return random.Random(int.from_bytes(digest[:8], "big"))  # noqa: S311  (reproducible demo data, not security)


def unit(*parts: Any) -> float:
    """A stable pseudo-random number in [0, 1) for the given parts."""
    return rng_for(*parts).random()


BY_NAME = {f.name: f for f in FACILITIES}
BY_KEY = {f.key: f for f in FACILITIES}

# ---- inventory -----------------------------------------------------------------------------------------------------
BASE_INVENTORY: dict[str, dict[str, int]] = {
    "MEDICAL_COLLEGE": {"ICU_BED": 48, "HDU_BED": 24, "EMERGENCY_BED": 36, "GENERAL_BED": 620, "NICU_BED": 26,
                        "PICU_BED": 12, "MATERNITY_BED": 70, "ISOLATION_BED": 20, "BURN_BED": 12, "PRIVATE_ROOM": 30,
                        "VENTILATOR": 38, "OXYGEN_SUPPORT": 160, "CARDIAC_MONITOR": 90, "DIALYSIS_MACHINE": 14,
                        "CATH_LAB": 2, "OPERATION_THEATRE": 16, "CT_SCAN": 2, "MRI": 2, "XRAY": 6, "ULTRASOUND": 8},
    "SUPER_SPECIALTY": {"ICU_BED": 32, "HDU_BED": 16, "EMERGENCY_BED": 16, "GENERAL_BED": 160, "PRIVATE_ROOM": 24,
                        "VENTILATOR": 22, "OXYGEN_SUPPORT": 60, "CARDIAC_MONITOR": 60, "DIALYSIS_MACHINE": 10,
                        "OPERATION_THEATRE": 8, "CT_SCAN": 1, "MRI": 1, "XRAY": 3, "ULTRASOUND": 4},
    "MULTI_SPECIALTY": {"ICU_BED": 14, "HDU_BED": 8, "EMERGENCY_BED": 10, "GENERAL_BED": 110, "PRIVATE_ROOM": 24,
                        "VENTILATOR": 8, "OXYGEN_SUPPORT": 40, "CARDIAC_MONITOR": 20, "OPERATION_THEATRE": 5,
                        "CT_SCAN": 1, "XRAY": 2, "ULTRASOUND": 3},
    "SUB_DISTRICT_HOSPITAL": {"ICU_BED": 6, "EMERGENCY_BED": 8, "GENERAL_BED": 70, "MATERNITY_BED": 16,
                              "VENTILATOR": 3, "OXYGEN_SUPPORT": 24, "OPERATION_THEATRE": 3, "XRAY": 2,
                              "ULTRASOUND": 2},
    "COMMUNITY_HEALTH_CENTRE": {"EMERGENCY_BED": 5, "GENERAL_BED": 30, "MATERNITY_BED": 8, "OXYGEN_SUPPORT": 10,
                                "OPERATION_THEATRE": 1, "XRAY": 1, "ULTRASOUND": 1},
    "PRIMARY_HEALTH_CENTRE": {"GENERAL_BED": 6, "MATERNITY_BED": 2, "OXYGEN_SUPPORT": 4},
}
SPECIAL_INVENTORY: dict[str, dict[str, int]] = {
    "hazratbal-children": {"PICU_BED": 12, "NICU_BED": 16, "EMERGENCY_BED": 10, "GENERAL_BED": 90, "VENTILATOR": 8,
                           "OXYGEN_SUPPORT": 40, "CARDIAC_MONITOR": 16, "XRAY": 2, "ULTRASOUND": 2, "CT_SCAN": 1},
    "nishat-maternity": {"MATERNITY_BED": 50, "NICU_BED": 12, "ICU_BED": 4, "EMERGENCY_BED": 6, "GENERAL_BED": 20,
                         "OPERATION_THEATRE": 4, "ULTRASOUND": 4, "OXYGEN_SUPPORT": 20},
    "channi-mch": {"MATERNITY_BED": 40, "NICU_BED": 10, "PICU_BED": 6, "EMERGENCY_BED": 8, "GENERAL_BED": 40,
                   "ICU_BED": 6, "OPERATION_THEATRE": 3, "ULTRASOUND": 3, "OXYGEN_SUPPORT": 24, "VENTILATOR": 4},
    "zabarwan": {"ICU_BED": 16, "HDU_BED": 10, "EMERGENCY_BED": 14, "GENERAL_BED": 120, "BURN_BED": 10,
                 "OPERATION_THEATRE": 8, "CT_SCAN": 1, "MRI": 1, "XRAY": 4, "VENTILATOR": 10, "OXYGEN_SUPPORT": 40},
}
FOCUS_ADD: dict[str, dict[str, int]] = {
    "heart": {"CATH_LAB": 2, "CARDIAC_MONITOR": 20, "ICU_BED": 6},
    "neuro": {"MRI": 1, "CT_SCAN": 1},
    "trauma": {"OPERATION_THEATRE": 2, "EMERGENCY_BED": 6, "ICU_BED": 4, "CT_SCAN": 1, "XRAY": 1},
    "maternity": {"MATERNITY_BED": 20, "NICU_BED": 6, "ULTRASOUND": 1},
    "children": {"PICU_BED": 6, "NICU_BED": 4},
    "burns": {"BURN_BED": 4},
    "pilgrim": {"EMERGENCY_BED": 4, "OXYGEN_SUPPORT": 10},
    "highway": {"EMERGENCY_BED": 4, "OPERATION_THEATRE": 1},
}
# Usual share of operational capacity in use, and how strongly it follows the time of day.
OCCUPANCY: dict[str, tuple[float, float, float]] = {  # code: (ratio, daily amplitude, IST peak hour)
    "ICU_BED": (0.86, 0.03, 22), "HDU_BED": (0.8, 0.04, 22), "EMERGENCY_BED": (0.6, 0.18, 20),
    "GENERAL_BED": (0.78, 0.04, 21), "NICU_BED": (0.82, 0.02, 12), "PICU_BED": (0.74, 0.04, 21),
    "MATERNITY_BED": (0.68, 0.05, 15), "ISOLATION_BED": (0.35, 0.02, 12), "BURN_BED": (0.6, 0.03, 12),
    "PRIVATE_ROOM": (0.72, 0.05, 20), "VENTILATOR": (0.7, 0.03, 22), "OXYGEN_SUPPORT": (0.55, 0.06, 23),
    "CARDIAC_MONITOR": (0.65, 0.05, 21), "DIALYSIS_MACHINE": (0.6, 0.3, 11), "CATH_LAB": (0.4, 0.3, 12),
    "OPERATION_THEATRE": (0.55, 0.35, 12), "CT_SCAN": (0.45, 0.3, 13), "MRI": (0.5, 0.3, 13),
    "XRAY": (0.35, 0.3, 12), "ULTRASOUND": (0.45, 0.3, 11),
}
# Pressure points that make the network realistic: winter respiratory load in the valley, a busy highway trauma unit.
PRESSURE = {("lidder-valley", "ICU_BED"): 1.2, ("dal-view", "ICU_BED"): 1.15, ("banihal", "EMERGENCY_BED"): 1.35,
            ("cims", "VENTILATOR"): 1.2, ("tims", "EMERGENCY_BED"): 1.2, ("sopore", "ICU_BED"): 1.25,
            ("pir-panjal", "ICU_BED"): 1.18}
EQUIPMENT_DOWN = {("ravi-lifeline", "CT_SCAN"): "CT scanner under scheduled maintenance",
                  ("cims", "MRI"): "One MRI unit down for coil replacement",
                  ("tims", "VENTILATOR"): "Two ventilators awaiting biomedical service",
                  ("chowgan", "XRAY"): "X-ray tube replacement ordered"}


def inventory(f: Facility) -> dict[str, int]:
    """Total capacity per resource type for a facility."""
    r = rng_for("inventory", f.key)
    base = dict(SPECIAL_INVENTORY.get(f.key) or BASE_INVENTORY[f.type])
    if f.key not in SPECIAL_INVENTORY:
        for tag in sorted(f.focus):
            for code, n in FOCUS_ADD.get(tag, {}).items():
                if f.type in ("PRIMARY_HEALTH_CENTRE",) and code not in ("EMERGENCY_BED", "OXYGEN_SUPPORT"):
                    continue
                base[code] = base.get(code, 0) + n
    out = {}
    for code, n in base.items():
        scale = 1.0 if n <= 2 else r.uniform(0.8, 1.2)
        out[code] = max(1, round(n * scale))
    return out


def out_of_service(f: Facility, code: str, total: int) -> int:
    if (f.key, code) in EQUIPMENT_DOWN:
        return 2 if code == "VENTILATOR" else 1
    if total >= 20 and unit("oos", f.key, code) < 0.25:
        return 1 + int(unit("oos-n", f.key, code) * max(1, total // 40))
    return 0


def target_occupied(f: Facility, code: str, capacity: int, at: datetime) -> float:
    ratio, amp, peak = OCCUPANCY.get(code, (0.6, 0.05, 14))
    ratio = min(1.0, ratio * PRESSURE.get((f.key, code), 1.0) * (0.88 + 0.22 * unit("ratio", f.key, code)))
    hour = at.astimezone(IST).hour + at.astimezone(IST).minute / 60
    season = amp * math.cos(2 * math.pi * (hour - peak) / 24)
    return max(0.0, min(1.0, ratio + season)) * capacity


def next_occupied(f: Facility, code: str, current: int, capacity: int, at: datetime, r: random.Random) -> int:
    """One step of a mean-reverting random walk towards the usual occupancy for this hour."""
    if capacity <= 0:
        return 0
    target = target_occupied(f, code, capacity, at)
    if capacity <= 3:  # small units: occupied or not
        return sum(1 for _ in range(capacity) if r.random() < target / capacity)
    step = 0.35 * (target - current) + r.gauss(0, max(0.6, 0.025 * capacity))
    return max(0, min(capacity, round(current + step)))


# ---- services & departments ----------------------------------------------------------------------------------------
ALL_SERVICES = ["EMERGENCY_DEPARTMENT", "TRAUMA_CENTRE", "AMBULANCE", "INTENSIVE_CARE", "NEONATAL_CARE",
                "CARDIAC_CATH", "STROKE_CARE", "DIALYSIS", "LABOUR_DELIVERY", "CAESAREAN_SECTION", "BURNS_CARE",
                "SURGERY", "OUTPATIENT", "BLOOD_BANK", "LABORATORY", "PHARMACY", "RADIOLOGY_IMAGING"]


def services(f: Facility, inv: dict[str, int]) -> list[str]:
    if f.type == "MEDICAL_COLLEGE":
        return list(ALL_SERVICES)
    s = {"LABORATORY", "PHARMACY"}
    if f.type != "PRIMARY_HEALTH_CENTRE" or "pilgrim" in f.focus:
        s |= {"EMERGENCY_DEPARTMENT", "AMBULANCE"}
    if f.type != "SUPER_SPECIALTY" or "heart" in f.focus:
        s.add("OUTPATIENT")
    if f.type == "PRIMARY_HEALTH_CENTRE":
        s.add("OUTPATIENT")
    if "ICU_BED" in inv or "PICU_BED" in inv:
        s.add("INTENSIVE_CARE")
    if "NICU_BED" in inv:
        s.add("NEONATAL_CARE")
    if "CATH_LAB" in inv:
        s |= {"CARDIAC_CATH"}
    if "CT_SCAN" in inv and ("heart" in f.focus or "neuro" in f.focus or f.type == "SUPER_SPECIALTY"):
        s.add("STROKE_CARE")
    if "DIALYSIS_MACHINE" in inv:
        s.add("DIALYSIS")
    if "MATERNITY_BED" in inv and inv["MATERNITY_BED"] >= 2:
        s.add("LABOUR_DELIVERY")
        if f.type != "PRIMARY_HEALTH_CENTRE" and "OPERATION_THEATRE" in inv:
            s.add("CAESAREAN_SECTION")
    if "BURN_BED" in inv:
        s.add("BURNS_CARE")
    if "OPERATION_THEATRE" in inv:
        s.add("SURGERY")
    if "trauma" in f.focus and f.type != "COMMUNITY_HEALTH_CENTRE":
        s |= {"TRAUMA_CENTRE", "BLOOD_BANK"}
    if f.type in ("SUB_DISTRICT_HOSPITAL", "MULTI_SPECIALTY") and unit("bloodbank", f.key) < 0.6:
        s.add("BLOOD_BANK")
    if any(c in inv for c in ("CT_SCAN", "MRI", "XRAY", "ULTRASOUND")):
        s.add("RADIOLOGY_IMAGING")
    return [c for c in ALL_SERVICES if c in s]


SERVICE_NOTES = {("ravi-lifeline", "RADIOLOGY_IMAGING"): ("LIMITED", "CT scanner under maintenance; X-ray working"),
                 ("tims", "BLOOD_BANK"): ("LIMITED", "O-negative stock low; other groups available"),
                 ("chowgan", "RADIOLOGY_IMAGING"): ("LIMITED", "Ultrasound only; X-ray tube awaited"),
                 ("lidder-valley", "INTENSIVE_CARE"): ("LIMITED", "ICU near capacity; call before referring"),
                 ("devika", "DIALYSIS"): ("LIMITED", "Evening dialysis slots only")}

OPD_EXCLUDE = {"EMERGENCY_MEDICINE", "CRITICAL_CARE", "ANAESTHESIOLOGY", "RADIOLOGY", "PATHOLOGY"}


def departments(f: Facility, svc: list[str]) -> list[str]:
    if f.type == "MEDICAL_COLLEGE":
        return ["EMERGENCY_MEDICINE", "GENERAL_MEDICINE", "CRITICAL_CARE", "CARDIOLOGY", "NEUROLOGY", "NEUROSURGERY",
                "GENERAL_SURGERY", "TRAUMA_SURGERY", "ORTHOPAEDICS", "PAEDIATRICS", "NEONATOLOGY",
                "OBSTETRICS_GYNAECOLOGY", "PULMONOLOGY", "NEPHROLOGY", "GASTROENTEROLOGY", "UROLOGY", "ONCOLOGY",
                "BURNS_PLASTIC_SURGERY", "PSYCHIATRY", "ENT", "OPHTHALMOLOGY", "DERMATOLOGY", "ANAESTHESIOLOGY",
                "RADIOLOGY", "PATHOLOGY", "DENTISTRY"]
    if f.key == "hazratbal-children":
        return ["PAEDIATRICS", "NEONATOLOGY", "EMERGENCY_MEDICINE", "CRITICAL_CARE", "GENERAL_SURGERY",
                "ANAESTHESIOLOGY", "RADIOLOGY", "PATHOLOGY"]
    if f.key == "nishat-maternity":
        return ["OBSTETRICS_GYNAECOLOGY", "NEONATOLOGY", "PAEDIATRICS", "ANAESTHESIOLOGY", "EMERGENCY_MEDICINE",
                "RADIOLOGY", "PATHOLOGY"]
    if f.type == "SUPER_SPECIALTY":
        if "trauma" in f.focus:
            return ["EMERGENCY_MEDICINE", "TRAUMA_SURGERY", "ORTHOPAEDICS", "NEUROSURGERY", "GENERAL_SURGERY",
                    "BURNS_PLASTIC_SURGERY", "CRITICAL_CARE", "ANAESTHESIOLOGY", "RADIOLOGY"]
        return ["EMERGENCY_MEDICINE", "CRITICAL_CARE", "CARDIOLOGY", "NEUROLOGY", "NEUROSURGERY", "NEPHROLOGY",
                "GENERAL_MEDICINE", "ANAESTHESIOLOGY", "RADIOLOGY", "PATHOLOGY"]
    if f.type == "MULTI_SPECIALTY":
        d = ["EMERGENCY_MEDICINE", "GENERAL_MEDICINE", "GENERAL_SURGERY", "ORTHOPAEDICS", "PAEDIATRICS",
             "CRITICAL_CARE", "ANAESTHESIOLOGY", "RADIOLOGY", "PATHOLOGY"]
        if "LABOUR_DELIVERY" in svc:
            d.append("OBSTETRICS_GYNAECOLOGY")
        if "NEONATAL_CARE" in svc:
            d.append("NEONATOLOGY")
        if "heart" in f.focus:
            d.append("CARDIOLOGY")
        if "DIALYSIS" in svc:
            d.append("NEPHROLOGY")
        extras = ["ENT", "OPHTHALMOLOGY", "DERMATOLOGY", "PULMONOLOGY", "GASTROENTEROLOGY", "UROLOGY", "PSYCHIATRY"]
        rr = rng_for("extras", f.key)
        d += rr.sample(extras, k=2 + rr.randint(0, 2))
        return d
    if f.type == "SUB_DISTRICT_HOSPITAL":
        d = ["EMERGENCY_MEDICINE", "GENERAL_MEDICINE", "GENERAL_SURGERY", "OBSTETRICS_GYNAECOLOGY", "PAEDIATRICS",
             "ORTHOPAEDICS", "ANAESTHESIOLOGY", "RADIOLOGY", "PATHOLOGY"]
        if "trauma" in f.focus:
            d.append("TRAUMA_SURGERY")
        if unit("sdh-ent", f.key) < 0.5:
            d.append("ENT")
        if unit("sdh-eye", f.key) < 0.5:
            d.append("OPHTHALMOLOGY")
        return d
    if f.type == "COMMUNITY_HEALTH_CENTRE":
        return ["GENERAL_MEDICINE", "EMERGENCY_MEDICINE", "OBSTETRICS_GYNAECOLOGY", "PAEDIATRICS", "DENTISTRY"]
    return ["GENERAL_MEDICINE"]


def doctors_per_department(f: Facility, specialty: str) -> int:
    if specialty in ("EMERGENCY_MEDICINE", "CRITICAL_CARE"):
        sizes = {"MEDICAL_COLLEGE": 4, "SUPER_SPECIALTY": 3, "MULTI_SPECIALTY": 3, "SUB_DISTRICT_HOSPITAL": 3}
        return sizes.get(f.type, 2)
    base = {"MEDICAL_COLLEGE": 2, "SUPER_SPECIALTY": 2, "MULTI_SPECIALTY": 1, "SUB_DISTRICT_HOSPITAL": 1}.get(f.type, 1)
    return base + (1 if unit("extra-doc", f.key, specialty) < 0.35 else 0)


# ---- duty roster ---------------------------------------------------------------------------------------------------
ROTATING = {"EMERGENCY_MEDICINE", "CRITICAL_CARE"}


def shifts_for_day(doctor_key: str, specialty: str, index: int, team: int, day: date
                   ) -> list[tuple[str, datetime, datetime]]:
    """(kind, start, end) windows for one doctor on one IST day.

    Emergency and ICU doctors rotate through morning / evening / night; other specialists work an OPD day shift
    six days a week and take turns being on call overnight. About one day in fourteen is leave.
    """
    def at(d: date, hh: int, mm: int = 0) -> datetime:
        return datetime.combine(d, time(hh, mm), tzinfo=IST)

    if unit("leave", doctor_key, day) < 0.07:
        return [("LEAVE", at(day, 9), at(day, 21))]  # starts after any overnight on-call has ended
    ordinal = day.toordinal()
    if specialty in ROTATING:
        slot = (ordinal + index) % max(3, team)
        if slot == 0:
            return [("ON_DUTY", at(day, 8), at(day, 14))]
        if slot == 1:
            return [("ON_DUTY", at(day, 14), at(day, 20))]
        if slot == 2:
            return [("ON_DUTY", at(day, 20), at(day + timedelta(days=1), 8))]
        return [("ON_CALL", at(day, 8), at(day, 20))]
    out: list[tuple[str, datetime, datetime]] = []
    if day.weekday() != 6:  # OPD runs Monday to Saturday
        out.append(("ON_DUTY", at(day, 9), at(day, 16)))
    if (ordinal + index) % max(2, team + 1) == 0:
        out.append(("ON_CALL", at(day, 16 if day.weekday() != 6 else 9), at(day + timedelta(days=1), 9)))
    return out


# ---- recorded symptom-model outputs ----------------------------------------------------------------------------------
@lru_cache(maxsize=1)
def recorded() -> dict[str, Any]:
    return json.loads(Path(__file__).with_name("recorded_intakes.json").read_text(encoding="utf-8"))


class ReplayEngine:
    """Returns the model output recorded for one synthetic intake (see ``prana.demo.record``)."""

    def __init__(self, intake_id: str):
        rec = recorded()
        self.provider, self.model = rec["provider"], rec["model"]
        self._item = rec["items"][intake_id]

    def extract(self, prompt: str) -> engines.EngineResult:
        it = self._item
        return engines.EngineResult(self.provider, self.model, it["status"], it["latency_ms"], dict(it["data"]))


INTAKE_BY_ID = {i["id"]: i for i in INTAKES}

# Recorded outputs we do not seed from because the small model chose an implausible type of care (the rules still
# behave safely; see docs/ACCESS_AND_INTAKE.md "Known model limitations"):
#   bp-en: a routine blood-pressure refill classified as "needs ICU care".
NOT_SEEDED = frozenset({"bp-en"})
SEED_INTAKES = [i for i in INTAKES if i["id"] not in NOT_SEEDED]

ABOUT_SOMEONE_ELSE = re.compile(
    r"\b(my|our)\s+(father|mother|son|daughter|child|wife|husband|brother|sister|grand\w*|uncle|aunt|newborn|baby)|"
    r"\b(father|mother|mother's|dad|grandmother|grandfather|child|newborn|baby)\b|papa|mummy|biwi|bach+e|beta\b",
    re.IGNORECASE)


def pick_patient(patients: list, intake: dict, year: int, r: random.Random, exclude: frozenset | set = frozenset()):
    """A synthetic account holder who plausibly sent this intake: the patient themself (similar age and gender) or,
    when the text is about someone else or a child, an adult relative. ``patients`` items start with (user, profile)."""
    age = intake.get("age") if intake.get("age") is not None else 35
    about_other = age < 18 or bool(ABOUT_SOMEONE_ELSE.search(intake.get("translation") or intake["text"]))
    if about_other:
        lo, hi = (24, 48) if age < 18 else ((max(20, age - 40), max(25, age - 20)) if age >= 55 else (20, 70))
    else:
        lo, hi = age - 5, age + 5
    pool = [p for p in patients if p[0].id not in exclude and p[1].year_of_birth
            and lo <= year - p[1].year_of_birth <= hi]
    if not about_other and intake.get("gender"):
        pool = [p for p in pool if p[1].gender == intake["gender"]] or pool
    return r.choice(pool or [p for p in patients if p[0].id not in exclude])
