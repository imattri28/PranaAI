"""Domain events: transactional outbox + fan-out bus.

* ``emit`` writes an ``outbox_events`` row in the caller's transaction (no lost or phantom events).
* ``dispatch_pending`` (worker, or the API's inline dispatcher when Redis is absent) publishes
  committed rows to the bus exactly once (``FOR UPDATE SKIP LOCKED`` + ``published_at``).
* The bus is Redis pub/sub when ``REDIS_URL`` is set (multi-process), otherwise in-process.
"""

from __future__ import annotations

import asyncio
import json
import logging
import threading
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import get_settings
from .metrics import OUTBOX_PUBLISHED
from .security import utcnow

log = logging.getLogger("prana.events")
CHANNEL = "prana.events"


def emit(db: Session, topic: str, payload: dict[str, Any], *, hospital_id: uuid.UUID | None = None,
         district_id: uuid.UUID | None = None, user_id: uuid.UUID | None = None) -> None:
    from ..resources.models import OutboxEvent

    db.add(OutboxEvent(topic=topic, hospital_id=hospital_id, district_id=district_id, user_id=user_id,
                       payload=json.loads(json.dumps(payload, default=str))))


# ------------------------------------------------------------------ in-process bus
class _LocalBus:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subs: set[tuple[asyncio.AbstractEventLoop, asyncio.Queue]] = set()

    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=1000)
        with self._lock:
            self._subs.add((asyncio.get_running_loop(), q))
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        with self._lock:
            self._subs = {s for s in self._subs if s[1] is not q}

    def publish(self, message: dict[str, Any]) -> None:
        with self._lock:
            subs = list(self._subs)
        for loop, q in subs:
            def _put(q=q) -> None:
                if q.full():  # slow consumer: drop oldest rather than block publishers
                    q.get_nowait()
                q.put_nowait(message)
            try:
                loop.call_soon_threadsafe(_put)
            except RuntimeError:  # loop closed
                self.unsubscribe(q)


local_bus = _LocalBus()


def _redis():
    url = get_settings().redis_url
    if not url:
        return None
    import redis

    return redis.Redis.from_url(url, socket_timeout=2, socket_connect_timeout=2)


def publish(message: dict[str, Any]) -> None:
    client = _redis()
    if client is not None:
        client.publish(CHANNEL, json.dumps(message, default=str))
    else:
        local_bus.publish(message)


def to_message(row) -> dict[str, Any]:
    return {"id": row.id, "topic": row.topic, "hospital_id": str(row.hospital_id) if row.hospital_id else None,
            "district_id": str(row.district_id) if row.district_id else None,
            "user_id": str(row.user_id) if row.user_id else None, "payload": row.payload,
            "created_at": row.created_at.isoformat()}


def dispatch_pending(db: Session, batch: int = 200) -> int:
    """Publish committed, unpublished outbox rows. Returns the number published."""
    from ..resources.models import OutboxEvent

    rows = db.execute(select(OutboxEvent).where(OutboxEvent.published_at.is_(None)).order_by(OutboxEvent.id)
                      .limit(batch).with_for_update(skip_locked=True)).scalars().all()
    published = 0
    for row in rows:
        try:
            publish(to_message(row))
            row.published_at = utcnow()
            published += 1
            OUTBOX_PUBLISHED.inc()
        except Exception as exc:  # keep the row for retry; record why
            row.attempts += 1
            row.last_error = f"{exc.__class__.__name__}: {exc}"[:500]
            log.warning("outbox_publish_failed", extra={"outbox_id": row.id, "error": row.last_error})
            break
    db.commit()
    return published


class InlineDispatcher:
    """Background thread used by the API process when no Redis/worker is configured (dev, tests)."""

    def __init__(self, interval: float = 0.5):
        self.interval = interval
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="prana-outbox", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def _run(self) -> None:
        from .db import session_factory

        while not self._stop.wait(self.interval):
            try:
                with session_factory()() as db:
                    while dispatch_pending(db):
                        pass
            except Exception as exc:  # database may be down; retry next tick
                log.debug("inline_dispatch_error", extra={"error": exc.__class__.__name__})


inline_dispatcher = InlineDispatcher()
