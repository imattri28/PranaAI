"""Prana AI — regular-care clinic module: patients, appointments, encounters, billing.

Scope amendment (user-directed, 2026-10-28): the prototype grows beyond emergency triage
into routine OPD care. Workflow/data concepts are modeled on OpenEMR (open-emr.org):
demographics -> scheduled appointment -> check-in -> encounter (fee sheet) -> invoice ->
payment, exposed as REST resources. All state is in-memory and seeded deterministically
(R-08); no network, no FastAPI imports here (mirrors §5.1 style).
"""
from __future__ import annotations

import logging
from datetime import timedelta

from pydantic import BaseModel, Field

import hospital_data as hd

logger = logging.getLogger("prana.clinic")

DEPARTMENTS = ["General Medicine", "Cardiology", "Orthopaedics", "Paediatrics",
               "Gynaecology", "Pulmonology"]
SLOTS = ["09:00", "10:00", "11:00", "12:00", "16:00", "17:00", "18:00"]
SLOT_CAPACITY = 4  # patients per facility+dept+slot
CONSULT_FEE = {"General Medicine": 300, "Cardiology": 600, "Orthopaedics": 400,
               "Paediatrics": 350, "Gynaecology": 450, "Pulmonology": 500}
PHARMACY_FEE = 120
DOCTORS = {  # demo names per department — synthetic data (§9.7 disclaimer applies)
    "General Medicine": "Dr. Anita Sharma", "Cardiology": "Dr. Vikram Mehta",
    "Orthopaedics": "Dr. Rajesh Khajuria", "Paediatrics": "Dr. Neha Gupta",
    "Gynaecology": "Dr. Shalini Devi", "Pulmonology": "Dr. Arif Malik",
}


class ClinicPatient(BaseModel):
    patient_id: str
    name: str
    age: int | None = None
    sex: str | None = None
    phone: str
    abha_id: str | None = None
    created_at: str


class Encounter(BaseModel):
    diagnosis: str = ""
    notes: str = ""
    prescriptions: list[str] = Field(default_factory=list)
    follow_up_date: str | None = None
    completed_at: str = ""


class Appointment(BaseModel):
    appt_id: str
    patient_id: str
    hospital_id: str
    department: str
    doctor: str
    date: str          # YYYY-MM-DD (IST)
    slot: str          # HH:MM
    reason: str = ""
    status: str = "BOOKED"   # BOOKED | CHECKED_IN | COMPLETED | CANCELLED
    booked_at: str = ""
    checked_in_at: str | None = None
    encounter: Encounter | None = None


class Bill(BaseModel):
    bill_id: str
    patient_id: str
    appt_id: str
    items: list[dict]           # OpenEMR-style fee sheet: [{"desc": str, "amount_inr": int}]
    total_inr: int = 0
    status: str = "UNPAID"      # UNPAID | PAID
    payment: dict | None = None # {"method": "cash"|"upi"|"card", "paid_at": iso}
    created_at: str = ""


PATIENTS: dict[str, ClinicPatient] = {}
APPTS: dict[str, Appointment] = {}
BILLS: dict[str, Bill] = {}
_SEQ = {"P": 1000, "A": 2000, "B": 3000}


def _next_id(kind: str) -> str:
    _SEQ[kind] += 1
    return f"{kind}-{_SEQ[kind]}"


def _today_ist() -> str:
    return hd.now_utc().astimezone(hd.IST).strftime("%Y-%m-%d")


def _yesterday_ist() -> str:
    return (hd.now_utc().astimezone(hd.IST) - timedelta(days=1)).strftime("%Y-%m-%d")


def register_patient(name: str, phone: str, age: int | None = None, sex: str | None = None,
                     abha_id: str | None = None) -> ClinicPatient:
    """Idempotent on phone: re-registering returns the existing record."""
    for p in PATIENTS.values():
        if p.phone == phone:
            return p
    p = ClinicPatient(patient_id=_next_id("P"), name=name, age=age, sex=sex, phone=phone,
                      abha_id=abha_id, created_at=hd.iso(hd.now_utc()))
    PATIENTS[p.patient_id] = p
    logger.info("clinic | registered | patient=%s phone=%s", p.patient_id, phone)
    return p


def find_patients(q: str) -> list[ClinicPatient]:
    q = (q or "").strip().lower()
    if not q:
        return list(PATIENTS.values())[:20]
    return [p for p in PATIENTS.values()
            if q in p.name.lower() or q in p.phone or q in (p.abha_id or "").lower()][:20]


def slot_free(hospital_id: str, department: str, date: str, slot: str) -> bool:
    used = sum(1 for a in APPTS.values() if a.hospital_id == hospital_id
               and a.department == department and a.date == date and a.slot == slot
               and a.status != "CANCELLED")
    return used < SLOT_CAPACITY


def slot_availability(hospital_id: str, department: str, date: str) -> dict[str, int]:
    used = {}
    for a in APPTS.values():
        if (a.hospital_id == hospital_id and a.department == department
                and a.date == date and a.status != "CANCELLED"):
            used[a.slot] = used.get(a.slot, 0) + 1
    return {s: max(0, SLOT_CAPACITY - used.get(s, 0)) for s in SLOTS}


def book_appointment(patient_id: str, hospital_id: str, department: str, date: str,
                     slot: str, reason: str = "") -> Appointment:
    if patient_id not in PATIENTS:
        raise KeyError("unknown patient")
    if hd.get_hospital(hospital_id) is None:
        raise KeyError("unknown hospital")
    if department not in DEPARTMENTS:
        raise KeyError("unknown department")
    if slot not in SLOTS:
        raise KeyError("unknown slot")
    if not slot_free(hospital_id, department, date, slot):
        raise PermissionError("slot full")
    a = Appointment(appt_id=_next_id("A"), patient_id=patient_id, hospital_id=hospital_id,
                    department=department, doctor=DOCTORS[department], date=date, slot=slot,
                    reason=reason[:200], booked_at=hd.iso(hd.now_utc()))
    APPTS[a.appt_id] = a
    logger.info("clinic | booked | appt=%s patient=%s %s %s %s", a.appt_id, patient_id,
                hospital_id, department, f"{date} {slot}")
    return a


def appointments(hospital_id: str | None = None, date: str | None = None,
                 patient_id: str | None = None) -> list[Appointment]:
    out = [a for a in APPTS.values()
           if (hospital_id is None or a.hospital_id == hospital_id)
           and (date is None or a.date == date)
           and (patient_id is None or a.patient_id == patient_id)]
    return sorted(out, key=lambda a: (a.date, a.slot))


def check_in(appt_id: str) -> Appointment:
    a = APPTS.get(appt_id) or (_ for _ in ()).throw(KeyError("unknown appointment"))
    if a.status != "BOOKED":
        raise PermissionError(f"cannot check in from status {a.status}")
    a.status = "CHECKED_IN"
    a.checked_in_at = hd.iso(hd.now_utc())
    logger.info("clinic | checked_in | appt=%s", appt_id)
    return a


def complete_visit(appt_id: str, diagnosis: str, notes: str, prescriptions: list[str],
                   follow_up_date: str | None) -> tuple[Appointment, Bill]:
    a = APPTS.get(appt_id) or (_ for _ in ()).throw(KeyError("unknown appointment"))
    if a.status != "CHECKED_IN":
        raise PermissionError(f"cannot complete from status {a.status} (check in first)")
    a.status = "COMPLETED"
    a.encounter = Encounter(diagnosis=diagnosis[:200], notes=notes[:500],
                            prescriptions=[p[:120] for p in prescriptions][:8],
                            follow_up_date=follow_up_date,
                            completed_at=hd.iso(hd.now_utc()))
    items = [{"desc": f"{a.department} consultation — {a.doctor}",
              "amount_inr": CONSULT_FEE[a.department]}]
    if prescriptions:
        items.append({"desc": "Pharmacy (demo dispensing)", "amount_inr": PHARMACY_FEE})
    bill = Bill(bill_id=_next_id("B"), patient_id=a.patient_id, appt_id=a.appt_id,
                items=items, total_inr=sum(i["amount_inr"] for i in items),
                created_at=hd.iso(hd.now_utc()))
    BILLS[bill.bill_id] = bill
    logger.info("clinic | completed | appt=%s bill=%s total=%s", appt_id, bill.bill_id,
                bill.total_inr)
    return a, bill


def pay_bill(bill_id: str, method: str) -> Bill:
    b = BILLS.get(bill_id) or (_ for _ in ()).throw(KeyError("unknown bill"))
    if b.status == "PAID":
        raise PermissionError("bill already paid")
    if method not in ("cash", "upi", "card"):
        raise KeyError("unknown payment method")
    b.status = "PAID"
    b.payment = {"method": method, "paid_at": hd.iso(hd.now_utc())}
    logger.info("clinic | paid | bill=%s method=%s", bill_id, method)
    return b


def bills(patient_id: str | None = None) -> list[Bill]:
    out = [b for b in BILLS.values() if patient_id is None or b.patient_id == patient_id]
    return sorted(out, key=lambda b: b.created_at, reverse=True)


def patient_record(pid: str) -> dict:
    p = PATIENTS.get(pid) or (_ for _ in ()).throw(KeyError("unknown patient"))
    return {"patient": p.model_dump(),
            "abha_summary": (hd.ABHA_RECORDS.get(p.abha_id) if p.abha_id else None),
            "appointments": [a.model_dump() for a in appointments(patient_id=pid)],
            "bills": [b.model_dump() for b in bills(patient_id=pid)]}


def _seed() -> None:
    """Deterministic demo history so screens look alive on first load."""
    t, y = _today_ist(), _yesterday_ist()
    demo = [("Ramesh Kumar", "987650001", 44, "M", "78-9012-3456-7890"),
            ("Asha Devi", "987650002", 39, "F", "45-6789-0123-4567"),
            ("Vikas Sharma", "987650003", 8, "M", None)]
    pids = [register_patient(n, ph, a, s, ab).patient_id
            for n, ph, a, s, ab in demo]
    a1 = book_appointment(pids[0], "H-KATRA-NSH", "Cardiology", t, "10:00",
                          "BP review, palpitations")
    check_in(a1.appt_id)
    a2, b2 = complete_visit(a1.appt_id, "Hypertension, controlled",
                            "Continue amlodipine. ECG normal.",
                            ["Amlodipine 5 mg"], None)
    pay_bill(b2.bill_id, "upi")
    book_appointment(pids[1], "P-KATRA-PHC", "Gynaecology", t, "11:00", "ANC check-up")
    book_appointment(pids[2], "P-KATRA-PHC", "Paediatrics", t, "17:00", "Fever follow-up")
    book_appointment(pids[0], "H-REASI-DH", "Orthopaedics", y, "09:00", "Knee pain")
    logger.info("clinic | seeded | patients=%d appts=%d bills=%d", len(PATIENTS),
                len(APPTS), len(BILLS))


if __name__ == "__main__":
    _seed()
    assert len(PATIENTS) == 3 and len(APPTS) == 4 and len(BILLS) == 1
    first = list(PATIENTS)[0]
    assert bills(patient_id=first)[0].status == "PAID"
    print("clinic OK —", len(PATIENTS), "patients,", len(APPTS), "appointments,",
          len(BILLS), "bills")
