"""Integration gateway: API clients, canonical event ingestion, CSV imports, sync health."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import uuid
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..audit import service as audit
from ..core.config import get_settings
from ..core.errors import AppError, Conflict, NotFound, ValidationFailed
from ..core.rbac import Principal
from ..core.security import new_api_key, utcnow
from ..hospitals.models import Hospital
from ..resources import service as resources
from ..resources.models import ResourceEvent
from .models import INTEGRATION_SCOPES, IdempotencyRecord, ImportBatch, IntegrationClient


# ------------------------------------------------------------------ clients
def create_client(db: Session, principal: Principal, h: Hospital, *, name: str, kind: str, vendor: str | None,
                  scopes: list[str], expected_interval_minutes: int, expires_in_days: int | None
                  ) -> tuple[IntegrationClient, str]:
    bad = sorted(set(scopes) - set(INTEGRATION_SCOPES))
    if bad or not scopes:
        raise ValidationFailed("Invalid scopes", code="SCOPES_INVALID", details={"invalid": bad,
                                                                                 "allowed": INTEGRATION_SCOPES})
    full, prefix, digest = new_api_key()
    client = IntegrationClient(hospital_id=h.id, name=name.strip(), kind=kind, vendor=vendor, key_prefix=prefix,
                               key_hash=digest, scopes=sorted(set(scopes)),
                               expected_interval_minutes=expected_interval_minutes, created_by=principal.user_id,
                               expires_at=utcnow() + timedelta(days=expires_in_days) if expires_in_days else None)
    db.add(client)
    db.flush()
    audit.record(db, action="integration.created", entity_type="integration_client", entity_id=client.id,
                 principal=principal, hospital_id=h.id,
                 after={"name": client.name, "kind": kind, "scopes": client.scopes, "key_prefix": prefix})
    db.commit()
    return client, full


def _client(db: Session, h: Hospital, client_id: uuid.UUID) -> IntegrationClient:
    c = db.get(IntegrationClient, client_id)
    if c is None or c.hospital_id != h.id:
        raise NotFound("Integration not found")
    return c


def revoke_client(db: Session, principal: Principal, h: Hospital, client_id: uuid.UUID) -> IntegrationClient:
    c = _client(db, h, client_id)
    if c.status == "REVOKED":
        raise Conflict("Already revoked", code="ALREADY_REVOKED")
    c.status, c.revoked_at = "REVOKED", utcnow()
    audit.record(db, action="integration.revoked", entity_type="integration_client", entity_id=c.id,
                 principal=principal, hospital_id=h.id)
    db.commit()
    return c


def rotate_client(db: Session, principal: Principal, h: Hospital, client_id: uuid.UUID
                  ) -> tuple[IntegrationClient, str]:
    old = _client(db, h, client_id)
    if old.status != "ACTIVE":
        raise Conflict("Only active keys can be rotated", code="NOT_ACTIVE")
    full, prefix, digest = new_api_key()
    old.key_prefix, old.key_hash = prefix, digest
    audit.record(db, action="integration.rotated", entity_type="integration_client", entity_id=old.id,
                 principal=principal, hospital_id=h.id, after={"key_prefix": prefix})
    db.commit()
    return old, full


def health(db: Session, clients: list[IntegrationClient]) -> list[dict[str, Any]]:
    now = utcnow()
    since = now - timedelta(hours=24)
    counts: dict[str, dict[str, int]] = {}
    if clients:
        refs = [f"integration:{c.id}" for c in clients]
        for ref, status, n in db.execute(select(ResourceEvent.source_ref, ResourceEvent.status, func.count())
                                         .where(ResourceEvent.source_ref.in_(refs), ResourceEvent.received_at >= since)
                                         .group_by(ResourceEvent.source_ref, ResourceEvent.status)):
            counts.setdefault(ref, {})[status] = n
    out = []
    for c in clients:
        if c.status != "ACTIVE":
            state = "REVOKED"
        elif c.last_success_at is None:
            state = "NEVER_CONNECTED"
        elif now - c.last_success_at <= timedelta(minutes=c.expected_interval_minutes * 2):
            state = "HEALTHY"
        elif now - c.last_success_at <= timedelta(minutes=c.expected_interval_minutes * 6):
            state = "DELAYED"
        else:
            state = "SILENT"
        out.append({"id": c.id, "hospital_id": c.hospital_id, "name": c.name, "kind": c.kind, "vendor": c.vendor,
                    "key_prefix": c.key_prefix, "scopes": c.scopes, "status": c.status, "health": state,
                    "expected_interval_minutes": c.expected_interval_minutes, "last_used_at": c.last_used_at,
                    "last_success_at": c.last_success_at, "last_error_at": c.last_error_at,
                    "last_error": c.last_error, "expires_at": c.expires_at, "created_at": c.created_at,
                    "events_24h": counts.get(f"integration:{c.id}", {})})
    return out


# ------------------------------------------------------------------ idempotent requests
def request_hash(body: Any) -> str:
    return hashlib.sha256(json.dumps(body, sort_keys=True, default=str).encode()).hexdigest()


def idempotent_replay(db: Session, scope: str, key: str | None, body_hash: str) -> IdempotencyRecord | None:
    if not key:
        return None
    if len(key) > 128:
        raise ValidationFailed("Idempotency-Key is too long", code="IDEMPOTENCY_KEY_INVALID")
    rec = db.get(IdempotencyRecord, (scope, key))
    if rec is not None and rec.request_hash != body_hash:
        raise Conflict("Idempotency-Key was already used with a different request body", code="IDEMPOTENCY_MISMATCH")
    return rec


def store_idempotent(db: Session, scope: str, key: str | None, body_hash: str, status: int, response: dict) -> None:
    if key:
        db.add(IdempotencyRecord(scope=scope, key=key, request_hash=body_hash, status_code=status,
                                 response=json.loads(json.dumps(response, default=str))))
        db.commit()


# ------------------------------------------------------------------ ingestion
def ingest_resource_events(db: Session, principal: Principal, h: Hospital, events: list[dict[str, Any]],
                           source: str) -> list[dict[str, Any]]:
    """Apply each canonical event in its own transaction; one bad event never blocks the batch."""
    client = db.get(IntegrationClient, principal.integration_client_id)
    results = []
    any_ok = False
    last_error: str | None = None
    for i, e in enumerate(events):
        update = resources.CanonicalUpdate(
            resource_code=e["resource_type"], total_capacity=e["total_capacity"], occupied=e["occupied"],
            reserved=e.get("reserved", 0), out_of_service=e.get("out_of_service", 0),
            source_timestamp=e["updated_at"], external_event_id=e["event_id"], available=e.get("available"),
            notes=e.get("notes"))
        try:
            r = resources.apply_update(db, principal, h, update, source=source)
            results.append({"index": i, "event_id": e["event_id"], "result": r.status,
                            "available": r.inventory.available, "version": r.inventory.version})
            any_ok = True
        except AppError as err:
            resources.record_rejection(db, h.id, update, source, principal.actor_label, err)
            last_error = f"{err.code}: {err.message}"
            results.append({"index": i, "event_id": e["event_id"], "result": "REJECTED",
                            "error": {"code": err.code, "message": err.message, "details": err.details}})
    if client is not None:
        now = utcnow()
        client = db.get(IntegrationClient, client.id)
        if any_ok:
            client.last_success_at = now
        if last_error:
            client.last_error_at, client.last_error = now, last_error[:500]
        client.last_used_at = now
        db.commit()
    return results


# ------------------------------------------------------------------ CSV imports
CSV_COLUMNS: dict[str, dict[str, bool]] = {  # column -> required
    "RESOURCES": {"resource_code": True, "total_capacity": True, "occupied": True, "reserved": False,
                  "out_of_service": False, "notes": False},
    "SERVICES": {"service_code": True, "status": True, "is_24x7": False, "notes": False},
    "DOCTORS": {"full_name": True, "registration_number": True, "specialty_code": True,
                "registration_council": False, "qualification": False, "phone": False, "email": False,
                "designation": False},
    "SCHEDULES": {"registration_number": True, "kind": True, "starts_at": True, "ends_at": True,
                  "registration_council": False, "notes": False},
}
_INT_FIELDS = {"total_capacity", "occupied", "reserved", "out_of_service"}
_SHIFT_KINDS = {"ON_DUTY", "ON_CALL", "EMERGENCY_COVER", "LEAVE", "UNAVAILABLE"}


def _parse_row(kind: str, raw: dict[str, str]) -> tuple[dict[str, Any] | None, list[str]]:
    errs: list[str] = []
    row: dict[str, Any] = {}
    for col, required in CSV_COLUMNS[kind].items():
        v = (raw.get(col) or "").strip()
        if not v:
            if required:
                errs.append(f"{col} is required")
            continue
        if col in _INT_FIELDS:
            if not v.isdigit():
                errs.append(f"{col} must be a whole number")
                continue
            row[col] = int(v)
        elif col == "is_24x7":
            if v.lower() not in ("true", "false", "yes", "no", "1", "0"):
                errs.append("is_24x7 must be yes/no")
                continue
            row[col] = v.lower() in ("true", "yes", "1")
        elif col in ("starts_at", "ends_at"):
            try:
                dt = datetime.fromisoformat(v.replace("Z", "+00:00"))
            except ValueError:
                errs.append(f"{col} must be ISO-8601, e.g. 2026-12-01T08:00:00+05:30")
                continue
            if dt.tzinfo is None:
                errs.append(f"{col} must include a timezone offset")
                continue
            row[col] = dt
        elif col in ("resource_code", "service_code", "specialty_code", "status", "kind"):
            row[col] = v.upper()
        else:
            row[col] = v[:500]
    if kind == "RESOURCES" and not errs:
        used = row["occupied"] + row.get("reserved", 0) + row.get("out_of_service", 0)
        if used > row["total_capacity"]:
            errs.append(f"occupied + reserved + out_of_service ({used}) exceeds total ({row['total_capacity']})")
    if kind == "SERVICES" and row.get("status") and row["status"] not in ("AVAILABLE", "LIMITED", "UNAVAILABLE"):
        errs.append("status must be AVAILABLE, LIMITED or UNAVAILABLE")
    if kind == "SCHEDULES" and not errs:
        if row["kind"] not in _SHIFT_KINDS:
            errs.append(f"kind must be one of {', '.join(sorted(_SHIFT_KINDS))}")
        elif row["ends_at"] <= row["starts_at"]:
            errs.append("ends_at must be after starts_at")
    return (None if errs else row), errs


def _catalogue_errors(db: Session, kind: str, rows: list[tuple[int, dict]]) -> dict[int, list[str]]:
    from ..hospitals.models import ServiceType, Specialty
    from ..resources.models import ResourceType

    field, model = {"RESOURCES": ("resource_code", ResourceType), "SERVICES": ("service_code", ServiceType),
                    "DOCTORS": ("specialty_code", Specialty)}.get(kind, (None, None))
    if field is None:
        return {}
    known = set(db.execute(select(model.code)).scalars())
    return {n: [f"unknown {field} '{r[field]}'"] for n, r in rows if r[field] not in known}


def preview_csv(db: Session, principal: Principal, h: Hospital, kind: str, filename: str, content: bytes
                ) -> ImportBatch:
    s = get_settings()
    if kind not in CSV_COLUMNS:
        raise ValidationFailed("Unknown import type", code="IMPORT_KIND_INVALID")
    if len(content) > s.csv_max_bytes:
        raise ValidationFailed(f"File is larger than {s.csv_max_bytes // 1024} KB", code="FILE_TOO_LARGE")
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ValidationFailed("File must be UTF-8 encoded CSV", code="FILE_ENCODING") from None
    if "\x00" in text:
        raise ValidationFailed("File does not look like CSV", code="FILE_NOT_CSV")
    reader = csv.DictReader(io.StringIO(text))
    header = [c.strip().lower() for c in (reader.fieldnames or [])]
    missing = [c for c, req in CSV_COLUMNS[kind].items() if req and c not in header]
    if missing:
        raise ValidationFailed("CSV is missing required columns", code="CSV_COLUMNS_MISSING",
                               details={"missing": missing, "expected": list(CSV_COLUMNS[kind])})
    reader.fieldnames = header
    good: list[tuple[int, dict]] = []
    errors: list[dict[str, Any]] = []
    for n, raw in enumerate(reader, start=2):  # line 1 is the header
        if n - 1 > s.csv_max_rows:
            raise ValidationFailed(f"CSV has more than {s.csv_max_rows} rows", code="CSV_TOO_MANY_ROWS")
        row, errs = _parse_row(kind, raw)
        if errs:
            errors.append({"line": n, "errors": errs})
        else:
            good.append((n, row))
    for n, errs in _catalogue_errors(db, kind, good).items():
        errors.append({"line": n, "errors": errs})
    bad_lines = {e["line"] for e in errors}
    rows = [{"line": n, **r} for n, r in good if n not in bad_lines]
    batch = ImportBatch(hospital_id=h.id, kind=kind, filename=filename[:255],
                        sha256=hashlib.sha256(content).hexdigest(), status="PREVIEWED",
                        row_count=len(rows) + len(bad_lines), error_count=len(bad_lines),
                        rows=json.loads(json.dumps(rows, default=str)), errors=sorted(errors, key=lambda e: e["line"]),
                        uploaded_by=principal.user_id)
    db.add(batch)
    audit.record(db, action="import.previewed", entity_type="import_batch", entity_id=batch.id, principal=principal,
                 hospital_id=h.id, meta={"kind": kind, "rows": batch.row_count, "errors": batch.error_count})
    db.commit()
    return batch


def commit_import(db: Session, principal: Principal, h: Hospital, batch_id: uuid.UUID, *, skip_invalid: bool
                  ) -> ImportBatch:
    from ..doctors import service as doctors
    from ..doctors.models import Doctor
    from ..hospitals import schemas as hschemas
    from ..hospitals import service as hospitals

    batch = db.execute(select(ImportBatch).where(ImportBatch.id == batch_id).with_for_update()).scalar_one_or_none()
    if batch is None or batch.hospital_id != h.id:
        raise NotFound("Import not found")
    if batch.status != "PREVIEWED":
        raise Conflict(f"Import is already {batch.status.lower()}", code="IMPORT_NOT_PENDING")
    if batch.error_count and not skip_invalid:
        raise Conflict("The file has invalid rows. Fix them or confirm skipping them.", code="IMPORT_HAS_ERRORS",
                       details={"error_count": batch.error_count})
    applied = 0
    try:
        for r in batch.rows:
            if batch.kind == "RESOURCES":
                resources.apply_update(db, principal, h, resources.CanonicalUpdate(
                    resource_code=r["resource_code"], total_capacity=r["total_capacity"], occupied=r["occupied"],
                    reserved=r.get("reserved", 0), out_of_service=r.get("out_of_service", 0), notes=r.get("notes"),
                    external_event_id=f"import:{batch.id}:{r['line']}"), source="CSV", commit=False)
            elif batch.kind == "SERVICES":
                _set_service_no_commit(db, principal, h, r, hospitals, hschemas)
            elif batch.kind == "DOCTORS":
                doctors.add_doctor(db, principal, h, r, commit=False)
            elif batch.kind == "SCHEDULES":
                council = r.get("registration_council") or "J&K Medical Council"
                doc = db.execute(select(Doctor).where(Doctor.registration_number == r["registration_number"].upper(),
                                                      Doctor.registration_council == council)).scalar_one_or_none()
                if doc is None:
                    raise ValidationFailed(f"Line {r['line']}: no doctor with registration "
                                           f"{r['registration_number']} at this hospital", code="IMPORT_ROW_FAILED")
                doctors.create_shift(db, principal, h, {
                    "doctor_id": doc.id, "kind": r["kind"], "starts_at": datetime.fromisoformat(r["starts_at"]),
                    "ends_at": datetime.fromisoformat(r["ends_at"]), "notes": r.get("notes")},
                    source="CSV", commit=False)
            applied += 1
    except AppError as err:
        db.rollback()
        batch = db.get(ImportBatch, batch_id)
        batch.status, batch.result = "FAILED", {"error": {"code": err.code, "message": err.message,
                                                          "details": err.details}, "applied_before_failure": 0}
        db.commit()
        raise AppError(f"Import failed and was rolled back: {err.message}", code="IMPORT_FAILED", status_code=422,
                       details={"cause": err.code}) from err
    batch.status, batch.committed_by, batch.committed_at = "COMMITTED", principal.user_id, utcnow()
    batch.result = {"applied": applied, "skipped_invalid": batch.error_count}
    audit.record(db, action="import.committed", entity_type="import_batch", entity_id=batch.id, principal=principal,
                 hospital_id=h.id, meta=batch.result | {"kind": batch.kind})
    db.commit()
    return batch


def _set_service_no_commit(db, principal, h, r, hospitals, hschemas) -> None:
    # set_service commits; for an all-or-nothing import we inline its logic without committing.
    from ..hospitals.models import HospitalService

    hs = db.execute(select(HospitalService).where(HospitalService.hospital_id == h.id,
                                                  HospitalService.service_code == r["service_code"])
                    ).scalar_one_or_none()
    if hs is None:
        hs = HospitalService(hospital_id=h.id, service_code=r["service_code"])
        db.add(hs)
    hs.status, hs.is_24x7, hs.notes, hs.source = r["status"], r.get("is_24x7", False), r.get("notes"), "CSV"
    hs.reported_at, hs.reported_by = utcnow(), principal.actor_label


def discard_import(db: Session, principal: Principal, h: Hospital, batch_id: uuid.UUID) -> ImportBatch:
    batch = db.get(ImportBatch, batch_id)
    if batch is None or batch.hospital_id != h.id:
        raise NotFound("Import not found")
    if batch.status != "PREVIEWED":
        raise Conflict(f"Import is already {batch.status.lower()}", code="IMPORT_NOT_PENDING")
    batch.status = "DISCARDED"
    db.commit()
    return batch


CSV_TEMPLATES = {
    "RESOURCES": "resource_code,total_capacity,occupied,reserved,out_of_service,notes\nICU_BED,20,14,1,2,\n"
                 "GENERAL_BED,120,96,0,4,\nVENTILATOR,8,5,0,1,\n",
    "SERVICES": "service_code,status,is_24x7,notes\nEMERGENCY_DEPARTMENT,AVAILABLE,yes,\n"
                "BLOOD_BANK,LIMITED,yes,O-negative short\n",
    "DOCTORS": "full_name,registration_number,specialty_code,registration_council,qualification,phone,email,"
               "designation\nDr Example Name,JKMC-00000,GENERAL_MEDICINE,J&K Medical Council,MBBS MD,,,Consultant\n",
    "SCHEDULES": "registration_number,kind,starts_at,ends_at,notes\n"
                 "JKMC-00000,ON_DUTY,2026-12-01T08:00:00+05:30,2026-12-01T16:00:00+05:30,\n",
}
