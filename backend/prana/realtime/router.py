"""Server-Sent Events stream of domain events, filtered by the caller's scope.

* Hospital users receive events for their hospitals.
* District authorities receive events for their districts; state authorities and platform admins all.
* Patients receive only events addressed to them (e.g. referral status changes).
"""

from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, Query, Request
from fastapi.responses import StreamingResponse

from ..core.config import get_settings
from ..core.db import session_factory
from ..core.deps import load_user_principal
from ..core.errors import NotAuthenticated
from ..core.events import CHANNEL, local_bus
from ..core.rbac import Principal, Role
from ..core.security import decode_jwt

router = APIRouter(tags=["realtime"])
HEARTBEAT_SECONDS = 20
# Topics that only carry operational/aggregate data (safe for authorities).
OPERATIONAL_TOPICS = {"resource.updated", "service.updated", "schedule.updated", "hospital.verification_changed",
                      "resource.stale", "integration.failed"}


def allowed(principal: Principal, msg: dict[str, Any]) -> bool:
    if msg.get("user_id") and principal.user_id and msg["user_id"] == str(principal.user_id):
        return True
    topic = msg.get("topic")
    hid, did = msg.get("hospital_id"), msg.get("district_id")
    if hid and hid in {str(g.hospital_id) for g in principal.grants if g.hospital_id}:
        return True
    if topic not in OPERATIONAL_TOPICS:
        return False
    if principal.is_platform_admin() or Role.STATE_AUTHORITY in principal.roles:
        return True
    return bool(did and did in {str(d) for d in principal.district_ids()})


async def _redis_messages() -> AsyncIterator[dict[str, Any]]:
    import redis.asyncio as aioredis

    client = aioredis.Redis.from_url(get_settings().redis_url)
    pubsub = client.pubsub()
    await pubsub.subscribe(CHANNEL)
    try:
        while True:
            m = await pubsub.get_message(ignore_subscribe_messages=True, timeout=HEARTBEAT_SECONDS)
            yield json.loads(m["data"]) if m else {}
    finally:
        await pubsub.unsubscribe(CHANNEL)
        await client.aclose()


async def _local_messages() -> AsyncIterator[dict[str, Any]]:
    q = local_bus.subscribe()
    try:
        while True:
            try:
                yield await asyncio.wait_for(q.get(), timeout=HEARTBEAT_SECONDS)
            except TimeoutError:
                yield {}
    finally:
        local_bus.unsubscribe(q)


def principal_from_ticket(ticket: str) -> Principal:
    claims = decode_jwt(ticket, "stream")
    if claims is None:
        raise NotAuthenticated("Stream ticket invalid or expired", code="TICKET_INVALID")
    with session_factory()() as db:
        return load_user_principal(db, uuid.UUID(claims["sub"]), mfa_verified=bool(claims.get("mfa")))


@router.get("/realtime/stream", summary="SSE stream (open with a ticket from POST /realtime/ticket)")
async def stream(request: Request, ticket: str = Query(..., max_length=2048)):
    principal = principal_from_ticket(ticket)
    source = _redis_messages() if get_settings().redis_url else _local_messages()

    async def events() -> AsyncIterator[str]:
        yield "retry: 5000\nevent: ready\ndata: {}\n\n"
        async for msg in source:
            if await request.is_disconnected():
                break
            if not msg:
                yield ": heartbeat\n\n"
                continue
            if allowed(principal, msg):
                yield f"id: {msg['id']}\nevent: {msg['topic']}\ndata: {json.dumps(msg, default=str)}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
