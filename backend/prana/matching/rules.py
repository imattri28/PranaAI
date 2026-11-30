"""Emergency red-flag rules and the need → capability taxonomy.

CLINICAL SAFETY STATUS: ``PENDING_CLINICAL_REVIEW``. These rules are deliberately conservative (they
over-trigger rather than under-trigger) and must be reviewed and signed off by a clinical advisor before any
live pilot. They do not diagnose: they only decide whether to show emergency guidance (call 112 / 108) and
which facility capabilities to look for. No AI/LLM is involved.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

RULESET_VERSION = "2026.11-draft"
CLINICAL_REVIEW_STATUS = "PENDING_CLINICAL_REVIEW"


@dataclass(frozen=True)
class Need:
    code: str
    label: str
    specialty: str | None = None
    services: tuple[str, ...] = ()
    resources: tuple[str, ...] = ()
    urgency: str = "ROUTINE"


NEEDS: dict[str, Need] = {n.code: n for n in [
    Need("CARDIAC_EMERGENCY", "Chest pain / heart emergency", "CARDIOLOGY",
         ("EMERGENCY_DEPARTMENT",), ("ICU_BED",), "EMERGENCY"),
    Need("STROKE", "Stroke symptoms", "NEUROLOGY", ("EMERGENCY_DEPARTMENT", "RADIOLOGY_IMAGING"),
         ("CT_SCAN", "ICU_BED"), "EMERGENCY"),
    Need("BREATHING_DIFFICULTY", "Severe breathing difficulty", "PULMONOLOGY", ("EMERGENCY_DEPARTMENT",),
         ("OXYGEN_SUPPORT", "VENTILATOR"), "EMERGENCY"),
    Need("MAJOR_TRAUMA", "Accident / major injury", "TRAUMA_SURGERY", ("EMERGENCY_DEPARTMENT", "BLOOD_BANK"),
         ("OPERATION_THEATRE", "ICU_BED"), "EMERGENCY"),
    Need("OBSTETRIC_EMERGENCY", "Pregnancy emergency / labour", "OBSTETRICS_GYNAECOLOGY",
         ("LABOUR_DELIVERY", "BLOOD_BANK"), ("MATERNITY_BED",), "EMERGENCY"),
    Need("NEWBORN_CARE", "Sick newborn", "NEONATOLOGY", ("NEONATAL_CARE",), ("NICU_BED",), "EMERGENCY"),
    Need("CHILD_EMERGENCY", "Seriously ill child", "PAEDIATRICS", ("EMERGENCY_DEPARTMENT",), ("PICU_BED",),
         "EMERGENCY"),
    Need("BURNS", "Burns", "BURNS_PLASTIC_SURGERY", ("BURNS_CARE",), ("BURN_BED",), "EMERGENCY"),
    Need("POISONING", "Poisoning / overdose / snake bite", "EMERGENCY_MEDICINE", ("EMERGENCY_DEPARTMENT",),
         ("ICU_BED",), "EMERGENCY"),
    Need("CRITICAL_CARE", "Needs ICU care", "CRITICAL_CARE", ("INTENSIVE_CARE",), ("ICU_BED",), "URGENT"),
    Need("VENTILATOR_SUPPORT", "Needs ventilator support", "CRITICAL_CARE", ("INTENSIVE_CARE",),
         ("VENTILATOR", "ICU_BED"), "URGENT"),
    Need("DIALYSIS", "Dialysis", "NEPHROLOGY", ("DIALYSIS",), ("DIALYSIS_MACHINE",), "URGENT"),
    Need("FRACTURE", "Fracture / bone injury", "ORTHOPAEDICS", ("RADIOLOGY_IMAGING",), ("XRAY",), "URGENT"),
    Need("CHILD_ILLNESS", "Child health (non-emergency)", "PAEDIATRICS", ("OUTPATIENT",), (), "ROUTINE"),
    Need("PREGNANCY_CARE", "Pregnancy check-up", "OBSTETRICS_GYNAECOLOGY", ("OUTPATIENT",), ("ULTRASOUND",),
         "ROUTINE"),
    Need("GENERAL_CONSULTATION", "Fever, infection or general illness", "GENERAL_MEDICINE", ("OUTPATIENT",), (),
         "ROUTINE"),
    Need("EMERGENCY_CARE", "Any emergency (unsure)", "EMERGENCY_MEDICINE", ("EMERGENCY_DEPARTMENT",),
         ("EMERGENCY_BED",), "EMERGENCY"),
]}


@dataclass(frozen=True)
class RedFlag:
    code: str
    need: str
    message: str
    patterns: tuple[str, ...] = field(default_factory=tuple)


# Patterns are matched on normalised lower-case text (English, Hinglish and common Hindi words).
RED_FLAGS: tuple[RedFlag, ...] = (
    RedFlag("CHEST_PAIN", "CARDIAC_EMERGENCY", "Chest pain can be a heart attack.",
            (r"chest\s*(pain|tight|pressure|heavy|discomfort)",
             r"pain\s*in\s*(the\s*|his\s*|her\s*|my\s*|their\s*)?chest",  # translation: "a pain in his chest"
             r"seene\s*(me|mein)?\s*dard", r"(सीने|छाती)\s*में\s*(दर्द|दरद)",  # Whisper also writes दरद
             r"heart\s*attack", r"dil\s*ka\s*daura")),
    RedFlag("STROKE_SIGNS", "STROKE", "Face drooping, arm weakness or slurred speech can be a stroke.",
            (r"face\s*(droop|drooping|tedha)", r"(arm|leg|side)\s*(weak|numb|paralys)", r"slurred\s*speech",
             r"can'?t\s*speak", r"stroke", r"lakwa", r"लकवा", r"muh\s*tedha")),
    # सा[ंँ]स: both spellings of साँस/सांस (with chandrabindu or anusvara) are common.
    RedFlag("BREATHING", "BREATHING_DIFFICULTY", "Severe difficulty breathing needs emergency care.",
            (r"(can'?t|cannot|unable to|difficulty|trouble|problem)\s*(in\s*)?breath", r"short(ness)?\s*of\s*breath",
             r"saans\s*(nahi|lene\s*me|phool)", r"सा[ंँ]स", r"choking", r"gasping", r"lips?\s*(blue|turning blue)")),
    RedFlag("UNCONSCIOUS", "EMERGENCY_CARE", "Unconsciousness or unresponsiveness is an emergency.",
            (r"unconscious", r"not\s*(waking|responding|responsive)", r"fainted", r"collapsed", r"behosh",
             r"बेहोश")),
    RedFlag("SEIZURE", "EMERGENCY_CARE", "A seizure (fit) needs urgent care.",
            (r"seizure", r"convuls", r"\bfits?\b", r"mirgi", r"दौरा")),
    RedFlag("SEVERE_BLEEDING", "MAJOR_TRAUMA", "Heavy bleeding that will not stop is an emergency.",
            (r"(heavy|severe|lot of|won'?t stop|not stopping)\s*bleed", r"bleeding\s*(heavily|a lot)",
             r"khoon\s*(beh|nikal)", r"खून")),
    RedFlag("MAJOR_TRAUMA", "MAJOR_TRAUMA", "Serious accidents and head injuries need emergency care.",
            (r"(road|car|bike|vehicle)\s*accident", r"head\s*injur", r"fell\s*from", r"hit\s*by",
             r"hadsa", r"accident")),
    RedFlag("PREGNANCY_DANGER", "OBSTETRIC_EMERGENCY", "Bleeding, severe pain or fits in pregnancy is an emergency.",
            (r"pregnan\w*.*(bleed|pain|fit|seizure)", r"(labou?r|delivery)\s*pain", r"water\s*broke",
             r"prasav", r"प्रसव")),
    RedFlag("POISONING", "POISONING", "Poisoning, overdose or snake bite needs emergency care.",
            (r"poison", r"overdose", r"swallowed\s*(pills|tablets|chemical)", r"snake\s*bite", r"zeher",
             r"saanp\s*ne\s*kaata", r"ज़हर|जहर")),
    RedFlag("SEVERE_BURNS", "BURNS", "Large or deep burns need emergency care.",
            (r"burn(s|t|ed)?\b.*(severe|large|face|whole)", r"(severe|bad)\s*burn", r"jal\s*gaya", r"जल\s*गय")),
    RedFlag("NEWBORN_DANGER", "NEWBORN_CARE", "A newborn who is not feeding, very cold/hot or breathing fast "
            "needs urgent care.", (r"newborn.*(not feeding|fever|cold|breathing|yellow)",
                                   r"baby\s*(not breathing|blue|limp)")),
    RedFlag("SUICIDE_RISK", "EMERGENCY_CARE", "If someone may harm themselves, get help now. Tele-MANAS: 14416.",
            (r"suicid", r"kill\s*(myself|himself|herself)", r"end\s*(my|his|her)\s*life", r"self\s*harm")),
)
_COMPILED = [(rf, [re.compile(p, re.IGNORECASE) for p in rf.patterns]) for rf in RED_FLAGS]

# Non-emergency keyword hints → need (used only when no red flag matched).
HINTS: tuple[tuple[str, str], ...] = (
    (r"dialysis|kidney", "DIALYSIS"), (r"fractur|broken\s*bone|haddi", "FRACTURE"),
    (r"pregnan|garbh", "PREGNANCY_CARE"), (r"\bchild\b|\bbaby\b|bacch", "CHILD_ILLNESS"),
    (r"ventilator", "VENTILATOR_SUPPORT"), (r"\bicu\b", "CRITICAL_CARE"),
    (r"fever|bukhar|cough|khansi|cold|vomit|diarr|infection|pain", "GENERAL_CONSULTATION"),
)


def normalise(text: str) -> str:
    t = unicodedata.normalize("NFKC", text or "").lower()
    return re.sub(r"\s+", " ", t).strip()


def detect_red_flags(text: str) -> list[RedFlag]:
    t = normalise(text)
    if not t:
        return []
    return [rf for rf, pats in _COMPILED if any(p.search(t) for p in pats)]


def interpret(text: str) -> str | None:
    flags = detect_red_flags(text)
    if flags:
        return flags[0].need
    t = normalise(text)
    for pat, need in HINTS:
        if re.search(pat, t):
            return need
    return None


def public_ruleset() -> dict:
    """Shipped to clients so the emergency banner can appear before any network round-trip."""
    return {"version": RULESET_VERSION, "clinical_review_status": CLINICAL_REVIEW_STATUS,
            "emergency_numbers": {"ambulance": "108", "emergency": "112", "mental_health": "14416"},
            "red_flags": [{"code": r.code, "need": r.need, "message": r.message, "patterns": list(r.patterns)}
                          for r in RED_FLAGS],
            "needs": [{"code": n.code, "label": n.label, "specialty": n.specialty, "services": list(n.services),
                       "resources": list(n.resources), "urgency": n.urgency} for n in NEEDS.values()]}
