from __future__ import annotations

import time

from fastapi import APIRouter, Response
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from sqlalchemy import text

from ... import __version__
from ...core.config import get_settings
from ...core.db import session_factory

router = APIRouter(tags=["platform"])


@router.get("/health", summary="Liveness and dependency health")
def health(response: Response):
    s = get_settings()
    checks: dict[str, dict] = {}
    t = time.perf_counter()
    try:
        with session_factory()() as db:
            db.execute(text("SELECT 1"))
            rev = db.execute(text("SELECT version_num FROM alembic_version")).scalar_one_or_none()
        checks["database"] = {"ok": True, "latency_ms": round((time.perf_counter() - t) * 1000, 1),
                              "migration": rev}
    except Exception as exc:  # report, never crash the health endpoint
        checks["database"] = {"ok": False, "error": exc.__class__.__name__}
    if s.redis_url:
        try:
            import redis

            redis.Redis.from_url(s.redis_url, socket_timeout=0.5, socket_connect_timeout=0.5).ping()
            checks["redis"] = {"ok": True}
        except Exception as exc:
            checks["redis"] = {"ok": False, "error": exc.__class__.__name__}
    ok = all(c["ok"] for c in checks.values())
    if not ok:
        response.status_code = 503
    return {"status": "ok" if ok else "degraded", "version": __version__, "environment": s.env, "checks": checks}


@router.get("/metrics", include_in_schema=False)
def metrics():
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)
