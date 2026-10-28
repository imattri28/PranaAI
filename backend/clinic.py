"""Prana AI — regular-care clinic module: patients, appointments, encounters, billing.

Scope amendment (user-directed, 2026-10-28): the prototype grows beyond emergency triage
into routine OPD care. Workflow/data concepts are modeled on OpenEMR (open-emr.org):
demographics -> scheduled appointment -> check-in -> encounter (fee sheet) -> invoice ->
payment, exposed as REST resources. No network, no FastAPI imports here (mirrors §5.1).

Storage: in-memory dicts by default (spec R-08). Setting PRANA_DB=<path> backs the same
API with a stdlib-sqlite3 store (JSON columns + indexed query columns + persisted ID
sequence), so registrations, visits and bills survive restarts. Emergency triage state
(locks, queues) stays in-memory by design — it is transient operational data.
"""
from __future__ import annotations

import json
import logging
import os
import sqlite3
import threading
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
_SEQ_START = {"P": 1000, "A": 2000, "B": 3000}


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


# --------------------------------------------------------------------------
# Storage back-ends (identical surface). In-memory default; sqlite when PRANA_DB set.
# --------------------------------------------------------------------------
class _MemoryStore:
    def __init__(self) -> None:
        self._patients: dict[str, ClinicPatient] = {}
        self._appts: dict[str, Appointment] = {}
        self._bills: dict[str, Bill] = {}
        self._seq = dict(_SEQ_START)

    def put_patient(self, p: ClinicPatient) -> None:
        self._patients[p.patient_id] = p

    def get_patient(self, pid: str) -> ClinicPatient | None:
        return self._patients.get(pid)

    def all_patients(self) -> list[ClinicPatient]:
        return list(self._patients.values())

    def put_appt(self, a: Appointment) -> None:
        self._appts[a.appt_id] = a

    def get_appt(self, aid: str) -> Appointment | None:
        return self._appts.get(aid)

    def find_appts(self, hospital_id: str | None, date: str | None,
                   patient_id: str | None) -> list[Appointment]:
        return [a for a in self._appts.values()
                if (hospital_id is None or a.hospital_id == hospital_id)
                and (date is None or a.date == date)
                and (patient_id is None or a.patient_id == patient_id)]

    def put_bill(self, b: Bill) -> None:
        self._bills[b.bill_id] = b

    def get_bill(self, bid: str) -> Bill | None:
        return self._bills.get(bid)

    def find_bills(self, patient_id: str | None) -> list[Bill]:
        return [b for b in self._bills.values()
                if patient_id is None or b.patient_id == patient_id]

    def next_seq(self, kind: str) -> int:
        self._seq[kind] += 1
        return self._seq[kind]


class _SqliteStore:
    """Same operations, backed by one sqlite file. JSON columns carry the full model;
    indexed columns serve the query predicates so the demo could scale past RAM."""

    def __init__(self, path: str) -> None:
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA synchronous=NORMAL")
        self._conn.executescript("""
        CREATE TABLE IF NOT EXISTS patients(
            patient_id TEXT PRIMARY KEY, phone TEXT NOT NULL, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS appointments(
            appt_id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, hospital_id TEXT NOT NULL,
            department TEXT NOT NULL, date TEXT NOT NULL, slot TEXT NOT NULL,
            status TEXT NOT NULL, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS bills(
            bill_id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, appt_id TEXT NOT NULL,
            status TEXT NOT NULL, created_at TEXT NOT NULL, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS seq(kind TEXT PRIMARY KEY, value INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS ix_appt_day ON appointments(hospital_id, date);
        CREATE INDEX IF NOT EXISTS ix_appt_patient ON appointments(patient_id);
        CREATE INDEX IF NOT EXISTS ix_bill_patient ON bills(patient_id);
        CREATE INDEX IF NOT EXISTS ix_patient_phone ON patients(phone);
        """)
        with self._lock:
            for kind, start in _SEQ_START.items():
                self._conn.execute("INSERT OR IGNORE INTO seq VALUES(?,?)", (kind, start))
            self._conn.commit()

    @staticmethod
    def _row(model_cls, data: str):
        return model_cls(**json.loads(data))

    def put_patient(self, p: ClinicPatient) -> None:
        with self._lock:
            self._conn.execute("INSERT OR REPLACE INTO patients VALUES(?,?,?)",
                               (p.patient_id, p.phone, p.model_dump_json()))
            self._conn.commit()

    def get_patient(self, pid: str) -> ClinicPatient | None:
        row = self._conn.execute("SELECT data FROM patients WHERE patient_id=?",
                                 (pid,)).fetchone()
        return self._row(ClinicPatient, row[0]) if row else None

    def all_patients(self) -> list[ClinicPatient]:
        rows = self._conn.execute("SELECT data FROM patients").fetchall()
        return [self._row(ClinicPatient, r[0]) for r in rows]

    def put_appt(self, a: Appointment) -> None:
        with self._lock:
            self._conn.execute("INSERT OR REPLACE INTO appointments VALUES(?,?,?,?,?,?,?,?)",
                               (a.appt_id, a.patient_id, a.hospital_id, a.department,
                                a.date, a.slot, a.status, a.model_dump_json()))
            self._conn.commit()

    def get_appt(self, aid: str) -> Appointment | None:
        row = self._conn.execute("SELECT data FROM appointments WHERE appt_id=?",
                                 (aid,)).fetchone()
        return self._row(Appointment, row[0]) if row else None

    def find_appts(self, hospital_id: str | None, date: str | None,
                   patient_id: str | None) -> list[Appointment]:
        rows = self._conn.execute(
            "SELECT data FROM appointments WHERE (:h IS NULL OR hospital_id=:h) "
            "AND (:d IS NULL OR date=:d) AND (:p IS NULL OR patient_id=:p)",
            {"h": hospital_id, "d": date, "p": patient_id}).fetchall()
        return [self._row(Appointment, r[0]) for r in rows]

    def put_bill(self, b: Bill) -> None:
        with self._lock:
            self._conn.execute("INSERT OR REPLACE INTO bills VALUES(?,?,?,?,?,?)",
                               (b.bill_id, b.patient_id, b.appt_id, b.status,
                                b.created_at, b.model_dump_json()))
            self._conn.commit()

    def get_bill(self, bid: str) -> Bill | None:
        row = self._conn.execute("SELECT data FROM bills WHERE bill_id=?",
                                 (bid,)).fetchone()
        return self._row(Bill, row[0]) if row else None

    def find_bills(self, patient_id: str | None) -> list[Bill]:
        rows = self._conn.execute(
            "SELECT data FROM bills WHERE (:p IS NULL OR patient_id=:p) "
            "ORDER BY created_at DESC", {"p": patient_id}).fetchall()
        return [self._row(Bill, r[0]) for r in rows]

    def next_seq(self, kind: str) -> int:
        with self._lock:
            self._conn.execute("UPDATE seq SET value=value+1 WHERE kind=?", (kind,))
            val = self._conn.execute("SELECT value FROM seq WHERE kind=?", (kind,)).fetchone()[0]
            self._conn.commit()
            return val


DB_PATH = os.getenv("PRANA_DB", "").strip()
_store: _MemoryStore | _SqliteStore = _SqliteStore(DB_PATH) if DB_PATH else _MemoryStore()


def _next_id(kind: str) -> str:
    return f"{kind}-{_store.next_seq(kind)}"


def _today_ist() -> str:
    return hd.now_utc().astimezone(hd.IST).strftime("%Y-%m-%d")


def _yesterday_ist() -> str:
    return (hd.now_utc().astimezone(hd.IST) - timedelta(days=1)).strftime("%Y-%m-%d")


# --------------------------------------------------------------------------
# Registry
# --------------------------------------------------------------------------
def register_patient(name: str, phone: str, age: int | None = None, sex: str | None = None,
                     abha_id: str | None = None) -> ClinicPatient:
    """Idempotent on phone: re-registering returns the existing record."""
    existing = patient_by_phone(phone)
    if existing:
        return existing
    p = ClinicPatient(patient_id=_next_id("P"), name=name, age=age, sex=sex, phone=phone,
                      abha_id=abha_id, created_at=hd.iso(hd.now_utc()))
    _store.put_patient(p)
    logger.info("clinic | registered | patient=%s phone=%s", p.patient_id, phone)
    return p


def get_patient(pid: str) -> ClinicPatient | None:
    return _store.get_patient(pid)


def patient_by_phone(phone: str) -> ClinicPatient | None:
    return next((p for p in _store.all_patients() if p.phone == phone), None)


def all_patients() -> list[ClinicPatient]:
    return _store.all_patients()


def find_patients(q: str) -> list[ClinicPatient]:
    q = (q or "").strip().lower()
    if not q:
        return all_patients()[:20]
    return [p for p in all_patients()
            if q in p.name.lower() or q in p.phone or q in (p.abha_id or "").lower()][:20]


# --------------------------------------------------------------------------
# Appointments
# --------------------------------------------------------------------------
def slot_free(hospital_id: str, department: str, date: str, slot: str) -> bool:
    used = sum(1 for a in _store.find_appts(hospital_id, date, None)
               if a.department == department and a.slot == slot and a.status != "CANCELLED")
    return used < SLOT_CAPACITY


def slot_availability(hospital_id: str, department: str, date: str) -> dict[str, int]:
    used: dict[str, int] = {}
    for a in _store.find_appts(hospital_id, date, None):
        if a.department == department and a.status != "CANCELLED":
            used[a.slot] = used.get(a.slot, 0) + 1
    return {s: max(0, SLOT_CAPACITY - used.get(s, 0)) for s in SLOTS}


def book_appointment(patient_id: str, hospital_id: str, department: str, date: str,
                     slot: str, reason: str = "") -> Appointment:
    if _store.get_patient(patient_id) is None:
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
    _store.put_appt(a)
    logger.info("clinic | booked | appt=%s patient=%s %s %s %s", a.appt_id, patient_id,
                hospital_id, department, f"{date} {slot}")
    return a


def appointments(hospital_id: str | None = None, date: str | None = None,
                 patient_id: str | None = None) -> list[Appointment]:
    return sorted(_store.find_appts(hospital_id, date, patient_id),
                  key=lambda a: (a.date, a.slot))


def check_in(appt_id: str) -> Appointment:
    a = _store.get_appt(appt_id)
    if a is None:
        raise KeyError("unknown appointment")
    if a.status != "BOOKED":
        raise PermissionError(f"cannot check in from status {a.status}")
    a.status = "CHECKED_IN"
    a.checked_in_at = hd.iso(hd.now_utc())
    _store.put_appt(a)
    logger.info("clinic | checked_in | appt=%s", appt_id)
    return a


def complete_visit(appt_id: str, diagnosis: str, notes: str, prescriptions: list[str],
                   follow_up_date: str | None) -> tuple[Appointment, Bill]:
    a = _store.get_appt(appt_id)
    if a is None:
        raise KeyError("unknown appointment")
    if a.status != "CHECKED_IN":
        raise PermissionError(f"cannot complete from status {a.status} (check in first)")
    a.status = "COMPLETED"
    a.encounter = Encounter(diagnosis=diagnosis[:200], notes=notes[:500],
                            prescriptions=[p[:120] for p in prescriptions][:8],
                            follow_up_date=follow_up_date,
                            completed_at=hd.iso(hd.now_utc()))
    _store.put_appt(a)
    items = [{"desc": f"{a.department} consultation — {a.doctor}",
              "amount_inr": CONSULT_FEE[a.department]}]
    if prescriptions:
        items.append({"desc": "Pharmacy dispensed at facility", "amount_inr": PHARMACY_FEE})
    bill = Bill(bill_id=_next_id("B"), patient_id=a.patient_id, appt_id=a.appt_id,
                items=items, total_inr=sum(i["amount_inr"] for i in items),
                created_at=hd.iso(hd.now_utc()))
    _store.put_bill(bill)
    logger.info("clinic | completed | appt=%s bill=%s total=%s", appt_id, bill.bill_id,
                bill.total_inr)
    return a, bill


# --------------------------------------------------------------------------
# Billing
# --------------------------------------------------------------------------
def pay_bill(bill_id: str, method: str) -> Bill:
    b = _store.get_bill(bill_id)
    if b is None:
        raise KeyError("unknown bill")
    if b.status == "PAID":
        raise PermissionError("bill already paid")
    if method not in ("cash", "upi", "card"):
        raise KeyError("unknown payment method")
    b.status = "PAID"
    b.payment = {"method": method, "paid_at": hd.iso(hd.now_utc())}
    _store.put_bill(b)
    logger.info("clinic | paid | bill=%s method=%s", bill_id, method)
    return b


def bills(patient_id: str | None = None) -> list[Bill]:
    return _store.find_bills(patient_id)


def reminders(date: str | None = None) -> list[dict]:
    """SMS-ready appointment reminders for one day (default: tomorrow, IST).
    Simulation only — the prototype has no real SMS gateway (§ SMS/offline mode)."""
    day = date or (hd.now_utc().astimezone(hd.IST) + timedelta(days=1)).strftime("%Y-%m-%d")
    out = []
    for a in appointments(date=day):
        if a.status != "BOOKED":
            continue
        p = _store.get_patient(a.patient_id)
        h = hd.get_hospital(a.hospital_id)
        text = (f"Prana AI: {p.name if p else a.patient_id}, reminder of your "
                f"{a.department} visit with {a.doctor} at {h.name if h else a.hospital_id} "
                f"on {a.date} at {a.slot}. Please carry your ABHA ID. — Prana AI")
        out.append({"appt_id": a.appt_id, "patient_name": p.name if p else "",
                    "phone": p.phone if p else "", "date": day, "slot": a.slot,
                    "sms_text": text, "chars": len(text)})
    return out


def patient_record(pid: str) -> dict:
    p = _store.get_patient(pid)
    if p is None:
        raise KeyError("unknown patient")
    return {"patient": p.model_dump(),
            "abha_summary": (hd.ABHA_RECORDS.get(p.abha_id) if p.abha_id else None),
            "appointments": [a.model_dump() for a in appointments(patient_id=pid)],
            "bills": [b.model_dump() for b in bills(patient_id=pid)]}


# --------------------------------------------------------------------------
# Demo seed — runs on every boot; only fills an empty registry (restart-safe).
# --------------------------------------------------------------------------
def _seed() -> None:
    if all_patients():
        return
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
    logger.info("clinic | seeded | patients=%d appts=%d bills=%d", len(all_patients()),
                len(appointments()), len(bills()))


if __name__ == "__main__":
    for label in ("memory", "sqlite"):
        _store = _SqliteStore(":memory:") if label == "sqlite" else _MemoryStore()
        _seed()
        assert len(all_patients()) == 3 and len(appointments()) == 4 and len(bills()) == 1
        first = all_patients()[0]
        assert bills(patient_id=first.patient_id)[0].status == "PAID"
        # idempotent: re-registering the same phone must not create a second patient
        again = register_patient("Ramesh Kumar", "987650001")
        assert again.patient_id == first.patient_id and len(all_patients()) == 3
        print(f"clinic OK [{label}] —", len(all_patients()), "patients,",
              len(appointments()), "appointments,", len(bills()), "bills")
