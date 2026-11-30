"""Background worker: ``python -m prana.worker``.

Jobs (single process; safe to run several replicas because every job uses row locks / SKIP LOCKED):
* every 0.5 s  — publish committed outbox events to Redis pub/sub
* every 60 s   — expire overdue referrals; raise stale-resource alerts once per report
* every 15 min — hourly capacity snapshot for trends (idempotent per hour bucket)
* every 30 s    — development only, DEMO_SIMULATION_ENABLED: keep the synthetic network live (prana.demo.simulate)
"""

from __future__ import annotations

import logging
import os
import signal
import time
from pathlib import Path

from sqlalchemy import select

from . import models  # noqa: F401  (register mappers)
from .core.config import get_settings
from .core.db import session_factory
from .core.events import dispatch_pending, emit
from .core.logging import configure_logging
from .core.security import utcnow
from .hospitals.models import Hospital
from .resources import service as resources
from .resources.models import OutboxEvent, ResourceInventory

log = logging.getLogger("prana.worker")
_running = True
_SIM_STATE: dict = {}
HEARTBEAT = Path(os.environ.get("PRANA_WORKER_HEARTBEAT", "/tmp/prana-worker-heartbeat"))  # noqa: S108


def raise_stale_alerts(db) -> int:
    """Emit one ``resource.stale`` event per (inventory row, version) that has crossed its threshold."""
    now = utcnow()
    rows = db.execute(select(ResourceInventory, Hospital).join(Hospital, Hospital.id == ResourceInventory.hospital_id)
                      .where(Hospital.verification_status == "VERIFIED", ResourceInventory.received_at.is_not(None))
                      ).all()
    th = resources.thresholds(db, list({inv.hospital_id for inv, _ in rows}))
    already = {(p["inventory_id"], p["version"]) for (p,) in db.execute(
        select(OutboxEvent.payload).where(OutboxEvent.topic == "resource.stale",
                                          OutboxEvent.created_at >= now.replace(hour=0, minute=0)))}
    n = 0
    for inv, h in rows:
        if resources.availability_status(inv, th[(inv.hospital_id, inv.resource_code)], now) != "STALE":
            continue
        if (str(inv.id), inv.version) in already:
            continue
        emit(db, "resource.stale", {"inventory_id": str(inv.id), "version": inv.version, "hospital_id": str(h.id),
                                    "hospital_name": h.name, "resource_code": inv.resource_code,
                                    "reported_at": inv.reported_at}, hospital_id=h.id, district_id=h.district_id)
        n += 1
    db.commit()
    return n


def run_periodic(last: dict[str, float]) -> None:
    from .analytics.service import take_snapshot
    from .referrals.service import expire_holds, expire_overdue

    now = time.monotonic()
    with session_factory()() as db:
        if now - last.get("minute", 0) >= 60:
            expired = expire_overdue(db)
            holds = expire_holds(db)
            stale = raise_stale_alerts(db)
            if expired or stale or holds:
                log.info("periodic", extra={"expired_referrals": expired, "expired_bed_holds": holds,
                                            "stale_alerts": stale})
            last["minute"] = now
        if now - last.get("snapshot", 0) >= 900:
            log.info("snapshot", extra={"rows": take_snapshot(db)})
            last["snapshot"] = now
    s = get_settings()
    if s.demo_simulation_enabled and not s.is_production_like and now - last.get("simulate", 0) >= 30:
        last["simulate"] = now
        from .demo import simulate

        with session_factory()() as db:
            try:
                out = simulate.tick(db, _SIM_STATE)
                if any(out.values()):
                    log.info("demo_simulation", extra={"sim": out})
            except Exception:
                db.rollback()
                log.exception("demo_simulation_failed")


def main() -> None:
    s = get_settings()
    configure_logging(s.log_level, s.log_json)
    if not s.redis_url:
        log.warning("REDIS_URL not set: events will only reach subscribers in this worker process")

    def _stop(*_):
        global _running
        _running = False

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)
    log.info("worker_started", extra={"environment": s.env})
    last: dict[str, float] = {}
    while _running:
        try:
            with session_factory()() as db:
                while dispatch_pending(db):
                    pass
            run_periodic(last)
            HEARTBEAT.touch()  # liveness signal for the container healthcheck
        except Exception:  # keep the worker alive; the DB may be restarting
            log.exception("worker_iteration_failed")
            time.sleep(2)
        time.sleep(0.5)
    log.info("worker_stopped")


if __name__ == "__main__":
    main()
