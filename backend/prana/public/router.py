from __future__ import annotations

from fastapi import APIRouter, Response

from ..core import ratelimit
from ..core.context import current_client_ip
from ..core.deps import DB
from . import service

router = APIRouter(tags=["public overview"])

CACHE_SECONDS = 15


@router.get("/public/overview", summary="Home-page overview: connected network, OpenStreetMap listings, latest reports")
def public_overview(db: DB, response: Response):
    ratelimit.hit(f"overview:ip:{current_client_ip()}", 120, 60)
    response.headers["Cache-Control"] = f"public, max-age={CACHE_SECONDS}"
    return service.overview(db)
