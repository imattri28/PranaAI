"""Audit trail writer. Call ``record`` inside the same transaction as the change it describes."""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from ..core.context import current_client_ip, current_request_id
from ..core.rbac import Principal
from ..core.security import utcnow
from .models import AuditLog

# Global advisory-lock key serialising chain appends (cheap at pilot write volumes).
_CHAIN_LOCK_KEY = 0x50524E41  # "PRNA"
# Fields that must never be copied into audit snapshots.
_SENSITIVE = {"password_hash", "mfa_secret_enc", "key_hash", "token_hash", "code_hash"}


def _jsonable(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _jsonable(v) for k, v in value.items() if k not in _SENSITIVE}
    if isinstance(value, (list, tuple, set)):
        return [_jsonable(v) for v in value]
    if isinstance(value, (uuid.UUID, Decimal)):
        return str(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Enum):
        return value.value
    return value


def record(db: Session, *, action: str, entity_type: str, entity_id: Any = None,
           principal: Principal | None = None, hospital_id: uuid.UUID | None = None,
           before: dict[str, Any] | None = None, after: dict[str, Any] | None = None,
           meta: dict[str, Any] | None = None, actor_type: str | None = None) -> AuditLog:
    if principal is None or principal.kind == "SYSTEM":
        a_type, a_id = actor_type or "SYSTEM", None
    elif principal.kind == "INTEGRATION":
        a_type, a_id = "INTEGRATION", str(principal.integration_client_id)
    else:
        a_type, a_id = "USER", str(principal.user_id) if principal.user_id else None

    db.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": _CHAIN_LOCK_KEY})
    prev = db.execute(select(AuditLog.hash).order_by(AuditLog.id.desc()).limit(1)).scalar_one_or_none()
    occurred = utcnow()
    body = {
        "occurred_at": occurred.isoformat(), "actor_type": a_type, "actor_id": a_id, "action": action,
        "entity_type": entity_type, "entity_id": str(entity_id) if entity_id is not None else None,
        "hospital_id": str(hospital_id) if hospital_id else None,
        "before": _jsonable(before), "after": _jsonable(after), "meta": _jsonable(meta), "prev_hash": prev,
    }
    digest = hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    row = AuditLog(
        occurred_at=occurred, actor_type=a_type, actor_id=a_id, action=action, entity_type=entity_type,
        entity_id=body["entity_id"], hospital_id=hospital_id, request_id=current_request_id(),
        ip=current_client_ip(), before=body["before"], after=body["after"], meta=body["meta"],
        prev_hash=prev, hash=digest,
    )
    db.add(row)
    db.flush()
    return row


def verify_chain(db: Session, limit: int | None = None) -> tuple[bool, int | None]:
    """Recompute the hash chain. Returns (ok, first_broken_id)."""
    q = select(AuditLog).order_by(AuditLog.id.asc())
    if limit:
        q = q.limit(limit)
    prev: str | None = None
    for row in db.execute(q).scalars():
        body = {
            "occurred_at": row.occurred_at.isoformat(), "actor_type": row.actor_type, "actor_id": row.actor_id,
            "action": row.action, "entity_type": row.entity_type, "entity_id": row.entity_id,
            "hospital_id": str(row.hospital_id) if row.hospital_id else None,
            "before": row.before, "after": row.after, "meta": row.meta, "prev_hash": row.prev_hash,
        }
        digest = hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        if row.prev_hash != prev or digest != row.hash:
            return False, row.id
        prev = row.hash
    return True, None


def snapshot(obj: Any, fields: list[str]) -> dict[str, Any]:
    return {f: _jsonable(getattr(obj, f, None)) for f in fields}
