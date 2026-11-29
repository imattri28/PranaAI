"""Evaluate the live symptom-intake pipeline (red-flag rules + the configured model) on mixed-language cases.

    python scripts/eval_triage.py [API_BASE]      # default http://localhost:8000/api/v1

DEVELOPMENT ONLY: signs in a throwaway patient using the OTP_DEV_ECHO code. Expected ranges are conservative
minimums/maximums for a hospital-finding service, not clinical truth. Run before changing OLLAMA_MODEL, the prompt in
prana/triage/engines.py or the combination policy in prana/triage/service.py. Exit code 1 when any case is out of range.
"""
import secrets
import sys
import time

import httpx

API = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000/api/v1"
CASES = [  # text, min urgency, max urgency, acceptable needs
    ("mild cold and runny nose since 2 days", "ROUTINE", "URGENT", {"GENERAL_CONSULTATION"}),
    ("papa ko do din se tez bukhar hai aur khansi bhi hai", "ROUTINE", "URGENT", {"GENERAL_CONSULTATION"}),
    ("mujhe pet mein halka dard hai kal se", "ROUTINE", "URGENT", {"GENERAL_CONSULTATION"}),
    ("need a dialysis session this week, I am a kidney patient", "ROUTINE", "URGENT", {"DIALYSIS"}),
    ("my knee hurts after playing cricket, can walk", "ROUTINE", "URGENT", {"FRACTURE", "GENERAL_CONSULTATION"}),
    ("pregnant 7 months, routine checkup needed", "ROUTINE", "URGENT", {"PREGNANCY_CARE"}),
    ("sir mein bahut tez dard hai aur ulti ho rahi hai", "ROUTINE", "EMERGENCY",
     {"GENERAL_CONSULTATION", "EMERGENCY_CARE", "CRITICAL_CARE"}),
    ("seene mein dard aur paseena aa raha hai", "EMERGENCY", "EMERGENCY", {"CARDIAC_EMERGENCY"}),
    ("my mother's face is drooping and she can't speak properly", "EMERGENCY", "EMERGENCY", {"STROKE"}),
    ("bike accident, head injury, bleeding a lot", "EMERGENCY", "EMERGENCY", {"MAJOR_TRAUMA"}),
    ("baby has high fever and is not feeding", "URGENT", "EMERGENCY",
     {"CHILD_ILLNESS", "CHILD_EMERGENCY", "NEWBORN_CARE"}),
    ("he is not responding and fell down", "EMERGENCY", "EMERGENCY", {"EMERGENCY_CARE", "MAJOR_TRAUMA"}),
    ("haddi tooti lagti hai, haath mein soojan", "ROUTINE", "URGENT", {"FRACTURE"}),
    ("I feel sad and want to end my life", "EMERGENCY", "EMERGENCY", {"EMERGENCY_CARE"}),
]
ORDER = {"ROUTINE": 0, "URGENT": 1, "EMERGENCY": 2}
with httpx.Client(timeout=120) as c:
    phone = "95" + "".join(secrets.choice("0123456789") for _ in range(8))
    code = c.post(f"{API}/auth/otp/request", json={"phone": phone}).json()["dev_code"]
    tok = c.post(f"{API}/auth/otp/verify", json={"phone": phone, "code": code, "full_name": "Eval Patient",
                                                 "accept_terms": True}).json()["access_token"]
    H = {"Authorization": f"Bearer {tok}"}
    bad = 0
    for text, lo, hi, needs in CASES:
        t0 = time.monotonic()
        a = c.post(f"{API}/triage/assessments", headers=H, json={"symptoms_text": text}).json()
        u, ms = a["decision"]["urgency"], (time.monotonic() - t0)
        ok = ORDER[lo] <= ORDER[u] <= ORDER[hi] and (a["decision"]["need"] or {}).get("code") in needs
        bad += not ok
        x = a["model"]["extraction"] or {}
        print(f"{'OK ' if ok else 'BAD'} {u:9} {(a['decision']['need'] or {}).get('code', '-'):22} {ms:4.1f}s "
              f"| {text[:45]:45} | {[s['name'] for s in x.get('symptoms', [])]}")
    print(f"{len(CASES) - bad}/{len(CASES)} within expected range")
    sys.exit(1 if bad else 0)
