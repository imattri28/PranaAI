"""Family Emergency Circle — emergency contacts, health profiles, one-tap SOS.

Phase 2: Family Circle with one-tap SOS that shares location and triggers triage.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Optional

from pydantic import BaseModel, Field

import hospital_data as hd
from main import require_staff, _staff_identity, _token_from_request, ApiError, _json, _b64u, _b64u_dec, AUTH_SECRET, AUTH_TTL_SECONDS, hd as hd_main

log = logging.getLogger("prana.family_circle")

CIRCLE_SECRET = os.getenv("CIRCLE_SECRET") or secrets.token_hex(32)
CIRCLE_TOKEN_TTL = int(os.getenv("CIRCLE_TOKEN_TTL", str(7 * 24 * 3600)))  # 7 days
SOS_EVENT_TTL = int(os.getenv("SOS_EVENT_TTL", str(24 * 3600)))  # 24 hours


class CircleMember(BaseModel):
    phone: str = Field(..., min_length=10, max_length=15)
    name: str = Field(..., min_length=1, max_length=80)
    relation: str = Field(..., max_length=30)
    notify_sos: bool = True
    notify_updates: bool = True


class HealthProfile(BaseModel):
    conditions: list[str] = Field(default_factory=list)
    allergies: list[str] = Field(default_factory=list)
    medications: list[str] = Field(default_factory=list)
    blood_group: Optional[str] = None
    emergency_notes: str = ""


class EmergencyCircle(BaseModel):
    circle_id: str
    owner_phone: str
    members: list[CircleMember] = Field(default_factory=list)
    health_profile: HealthProfile = Field(default_factory=HealthProfile)
    created_at: str
    updated_at: str


class SOSEvent(BaseModel):
    event_id: str
    circle_id: str
    triggered_by: str
    location: dict
    triage_result: Optional[dict] = None
    hospital_recommendation: Optional[dict] = None
    status: str = "ACTIVE"  # ACTIVE | RESOLVED | CANCELLED
    created_at: str
    resolved_at: Optional[str] = None
    notified_members: list[str] = Field(default_factory=list)


CIRCLES: dict[str, EmergencyCircle] = {}
CIRCLE_TOKENS: dict[str, dict] = {}  # token -> {circle_id, phone, exp}
SOS_EVENTS: dict[str, SOSEvent] = {}
SOS_WS_ROOMS: dict[str, set] = {}  # circle_id -> set of WebSockets


def _make_circle_token(circle_id: str, phone: str) -> str:
    payload = _b64u(json.dumps({"circle_id": circle_id, "phone": phone,
                                 "exp": int(time.time()) + CIRCLE_TOKEN_TTL}).encode())
    sig = _b64u(hmac.new(CIRCLE_SECRET.encode(), payload.encode(), hashlib.sha256).digest())
    return f"{payload}.{sig}"


def _verify_circle_token(token: str) -> Optional[dict]:
    try:
        payload, sig = token.split(".")
        want = _b64u(hmac.new(CIRCLE_SECRET.encode(), payload.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, want):
            return None
        data = json.loads(_b64u_dec(payload))
        if data.get("exp", 0) < int(time.time()):
            return None
        return data
    except Exception:
        return None


def _generate_circle_id() -> str:
    return f"CIR-{secrets.token_hex(6).upper()}"


def _generate_event_id() -> str:
    return f"SOS-{int(time.time())}-{secrets.token_hex(4).upper()}"


async def _notify_circle_ws(circle_id: str, event: dict) -> int:
    """Broadcast to all WebSocket clients in the circle room."""
    sent = 0
    for ws in list(SOS_WS_ROOMS.get(circle_id, set())):
        try:
            await ws.send_json(event)
            sent += 1
        except Exception:
            SOS_WS_ROOMS.setdefault(circle_id, set()).discard(ws)
    return sent


async def create_circle(owner_phone: str, name: str = "", relation: str = "Self") -> EmergencyCircle:
    """Create a new emergency circle."""
    circle = EmergencyCircle(
        circle_id=_generate_circle_id(),
        owner_phone=owner_phone,
        members=[CircleMember(phone=owner_phone, name=name or "Me", relation=relation)],
        health_profile=HealthProfile(),
        created_at=datetime.now(timezone.utc).isoformat(),
        updated_at=datetime.now(timezone.utc).isoformat()
    )
    CIRCLES[circle.circle_id] = circle
    log.info("circle | created | circle_id=%s owner=%s", circle.circle_id, owner_phone)
    return circle


def get_circle(circle_id: str) -> Optional[EmergencyCircle]:
    return CIRCLES.get(circle_id)


def get_circle_by_phone(phone: str) -> Optional[EmergencyCircle]:
    for c in CIRCLES.values():
        if any(m.phone == phone for m in c.members):
            return c
    return None


async def add_member(circle_id: str, member: CircleMember, requester_phone: str) -> EmergencyCircle:
    circle = CIRCLES.get(circle_id)
    if not circle:
        raise ApiError(404, "NOT_FOUND", "Circle not found")
    if circle.owner_phone != requester_phone:
        raise ApiError(403, "FORBIDDEN", "Only circle owner can add members")
    if any(m.phone == member.phone for m in circle.members):
        raise ApiError(409, "CONFLICT", "Member already in circle")
    circle.members.append(member)
    circle.updated_at = datetime.now(timezone.utc).isoformat()
    log.info("circle | member_added | circle_id=%s phone=%s", circle_id, member.phone)
    return circle


async def remove_member(circle_id: str, phone: str, requester_phone: str) -> EmergencyCircle:
    circle = CIRCLES.get(circle_id)
    if not circle:
        raise ApiError(404, "NOT_FOUND", "Circle not found")
    if circle.owner_phone != requester_phone:
        raise ApiError(403, "FORBIDDEN", "Only circle owner can remove members")
    if phone == circle.owner_phone:
        raise ApiError(400, "VALIDATION_ERROR", "Cannot remove circle owner")
    circle.members = [m for m in circle.members if m.phone != phone]
    circle.updated_at = datetime.now(timezone.utc).isoformat()
    log.info("circle | member_removed | circle_id=%s phone=%s", circle_id, phone)
    return circle


async def update_health_profile(circle_id: str, profile: HealthProfile, phone: str) -> EmergencyCircle:
    circle = CIRCLES.get(circle_id)
    if not circle:
        raise ApiError(404, "NOT_FOUND", "Circle not found")
    if not any(m.phone == phone for m in circle.members):
        raise ApiError(403, "FORBIDDEN", "Not a member of this circle")
    circle.health_profile = profile
    circle.updated_at = datetime.now(timezone.utc).isoformat()
    log.info("circle | health_updated | circle_id=%s phone=%s", circle_id, phone)
    return circle


async def get_circle_token(circle_id: str, phone: str) -> str:
    circle = CIRCLES.get(circle_id)
    if not circle or not any(m.phone == phone for m in circle.members):
        raise ApiError(404, "NOT_FOUND", "Circle not found or not a member")
    token = _make_circle_token(circle_id, phone)
    CIRCLE_TOKENS[token] = {"circle_id": circle_id, "phone": phone, "exp": int(time.time()) + CIRCLE_TOKEN_TTL}
    return token


async def trigger_sos(circle_id: str, triggered_by: str, location: dict, 
                      triage_text: str = "", age: Optional[int] = None, 
                      vitals: Optional[dict] = None) -> SOSEvent:
    """Trigger an SOS event for the circle. Runs triage and dispatches to hospital."""
    circle = CIRCLES.get(circle_id)
    if not circle:
        raise ApiError(404, "NOT_FOUND", "Circle not found")
    if not any(m.phone == triggered_by for m in circle.members):
        raise ApiError(403, "FORBIDDEN", "Not a member of this circle")
    
    # Run triage if text provided
    triage_result = None
    hospital_rec = None
    if triage_text:
        from main import run_triage, score_hospitals, TriageRequest
        triage_req = TriageRequest(text=triage_text, age=age, vitals=vitals)
        triage_result = await run_triage(triage_req)
        
        # Get hospital recommendations
        lat = location.get("lat", 32.9910)
        lon = location.get("lon", 74.9320)
        route_result = score_hospitals(lat, lon, triage_result["mode"],
                                       triage_result["esi_level"],
                                       triage_result["required_infrastructure"], 3)
        hospital_rec = route_result
    
    event = SOSEvent(
        event_id=_generate_event_id(),
        circle_id=circle_id,
        triggered_by=triggered_by,
        location=location,
        triage_result=triage_result,
        hospital_recommendation=hospital_rec,
        status="ACTIVE",
        created_at=datetime.now(timezone.utc).isoformat()
    )
    SOS_EVENTS[event.event_id] = event
    
    # Notify circle members via WebSocket
    notify_data = {
        "event": "SOS_TRIGGERED",
        "ts": datetime.now(timezone.utc).isoformat(),
        "circle_id": circle_id,
        "data": {
            "event_id": event.event_id,
            "triggered_by": triggered_by,
            "location": location,
            "triage": triage_result,
            "hospital": hospital_rec
        }
    }
    await _notify_circle_ws(circle_id, notify_data)
    
    # Track notified members (in real impl, would send SMS/push)
    event.notified_members = [m.phone for m in circle.members if m.notify_sos]
    
    log.info("sos | triggered | event_id=%s circle=%s by=%s", event.event_id, circle_id, triggered_by)
    return event


def get_sos_event(event_id: str) -> Optional[SOSEvent]:
    return SOS_EVENTS.get(event_id)


def get_circle_sos_events(circle_id: str) -> list[SOSEvent]:
    return [e for e in SOS_EVENTS.values() if e.circle_id == circle_id]


async def resolve_sos(event_id: str, resolved_by: str) -> SOSEvent:
    event = SOS_EVENTS.get(event_id)
    if not event:
        raise ApiError(404, "NOT_FOUND", "SOS event not found")
    circle = CIRCLES.get(event.circle_id)
    if not circle or not any(m.phone == resolved_by for m in circle.members):
        raise ApiError(403, "FORBIDDEN", "Not authorized to resolve")
    event.status = "RESOLVED"
    event.resolved_at = datetime.now(timezone.utc).isoformat()
    
    notify_data = {
        "event": "SOS_RESOLVED",
        "ts": datetime.now(timezone.utc).isoformat(),
        "circle_id": event.circle_id,
        "data": {"event_id": event_id, "resolved_by": resolved_by}
    }
    await _notify_circle_ws(event.circle_id, notify_data)
    
    log.info("sos | resolved | event_id=%s by=%s", event_id, resolved_by)
    return event


async def sos_websocket(ws, circle_id: str, token: str):
    """WebSocket for real-time SOS updates."""
    creds = _verify_circle_token(token)
    if not creds or creds.get("circle_id") != circle_id:
        await ws.close(code=4401)
        return
    if circle_id not in CIRCLES:
        await ws.close(code=4404)
        return
    
    await ws.accept()
    SOS_WS_ROOMS.setdefault(circle_id, set()).add(ws)
    
    # Send current active SOS events
    active_events = [e.model_dump() for e in SOS_EVENTS.values() 
                     if e.circle_id == circle_id and e.status == "ACTIVE"]
    await ws.send_json({"event": "CONNECTED", "circle_id": circle_id, "active_events": active_events})
    
    try:
        while True:
            msg = await ws.receive_text()
            # Heartbeat
            if json.loads(msg).get("type") == "ping":
                await ws.send_json({"event": "PONG"})
    except Exception:
        pass
    finally:
        SOS_WS_ROOMS.get(circle_id, set()).discard(ws)


if __name__ == "__main__":
    import asyncio
    async def test():
        c = await create_circle("9876543210", "Ravi", "Self")
        print(c)
        c = await add_member(c.circle_id, CircleMember(phone="9876543211", name="Priya", relation="Wife"), "9876543210")
        print(c)
        token = await get_circle_token(c.circle_id, "9876543210")
        print("token:", token)
        sos = await trigger_sos(c.circle_id, "9876543210", {"lat": 32.99, "lon": 74.93}, 
                                "chest pain and sweating", age=55)
        print(sos)
    asyncio.run(test())