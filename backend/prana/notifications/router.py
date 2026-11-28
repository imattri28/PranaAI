from __future__ import annotations

import uuid

from fastapi import APIRouter, Query, Response

from ..core.deps import DB, CurrentPrincipal
from . import service

router = APIRouter(tags=["notifications"])


@router.get("/notifications", summary="My notifications")
def list_notifications(principal: CurrentPrincipal, db: DB, unread_only: bool = False,
                       limit: int = Query(30, ge=1, le=100), offset: int = Query(0, ge=0)):
    return service.inbox(db, principal.user_id, unread_only=unread_only, limit=limit, offset=offset)


@router.post("/notifications/{notification_id}/read", status_code=204)
def read_one(notification_id: uuid.UUID, principal: CurrentPrincipal, db: DB):
    service.mark_read(db, principal.user_id, notification_id)
    return Response(status_code=204)


@router.post("/notifications/read-all", status_code=204)
def read_all(principal: CurrentPrincipal, db: DB):
    service.mark_read(db, principal.user_id, None)
    return Response(status_code=204)
