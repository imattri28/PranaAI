"""Notifications: in-app inbox is the source of truth; SMS/email are best-effort deliveries via providers."""

from __future__ import annotations

import logging
import uuid
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..core.errors import NotFound
from ..core.events import emit
from ..core.security import utcnow
from .models import Notification
from .providers import DeliveryError, sms_provider

log = logging.getLogger("prana.notify")


def notify(db: Session, user_id: uuid.UUID, *, kind: str, title: str, body: str, data: dict[str, Any] | None = None,
           sms_to: str | None = None) -> Notification:
    """Create an inbox notification (in the caller's transaction) and optionally attempt an SMS."""
    n = Notification(user_id=user_id, kind=kind, title=title[:200], body=body, data=data, deliveries={})
    db.add(n)
    db.flush()
    deliveries: dict[str, Any] = {"in_app": "stored"}
    if sms_to:
        try:
            deliveries["sms"] = {"status": "sent", "provider": sms_provider().send(sms_to, f"Prana AI: {body}"[:300])}
        except DeliveryError as exc:  # never fail the business transaction because SMS failed
            deliveries["sms"] = {"status": "failed", "error": str(exc)[:200]}
            log.warning("sms_delivery_failed", extra={"notification_id": str(n.id)})
    n.deliveries = deliveries
    emit(db, "notification.created", {"notification_id": str(n.id), "kind": kind, "title": n.title},
         user_id=user_id)
    return n


def inbox(db: Session, user_id: uuid.UUID, *, unread_only: bool, limit: int, offset: int) -> dict[str, Any]:
    stmt = select(Notification).where(Notification.user_id == user_id)
    if unread_only:
        stmt = stmt.where(Notification.read_at.is_(None))
    rows = db.execute(stmt.order_by(Notification.created_at.desc()).limit(limit).offset(offset)).scalars().all()
    unread = db.execute(select(func.count()).select_from(Notification).where(
        Notification.user_id == user_id, Notification.read_at.is_(None))).scalar_one()
    return {"items": [{"id": n.id, "kind": n.kind, "title": n.title, "body": n.body, "data": n.data,
                       "created_at": n.created_at, "read_at": n.read_at} for n in rows], "unread": unread}


def mark_read(db: Session, user_id: uuid.UUID, notification_id: uuid.UUID | None) -> None:
    if notification_id is not None:
        n = db.get(Notification, notification_id)
        if n is None or n.user_id != user_id:
            raise NotFound("Notification not found")
        n.read_at = n.read_at or utcnow()
    else:
        db.execute(update(Notification).where(Notification.user_id == user_id, Notification.read_at.is_(None))
                   .values(read_at=utcnow()))
    db.commit()
