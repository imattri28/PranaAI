"""Ambulance GPS Tracking — live location, ETA, geofence alerts.

Phase 2: Real-time ambulance tracking with WebSocket updates and hospital geofencing.
"""
from __future__ import annotations

import asyncio
import json
import logging
import secrets
import time
from datetime import datetime, timezone
from typing import Optional

from pydantic import BaseModel, Field

import hospital_data as hd
from main import DASH, _bed_state, hd as hd_main, require_staff, _staff_identity, _token_from_request, ApiError, _json, _haversine_km

log = logging.getLogger("prana.ambulance")

AMBULANCE_WS_ROOMS: dict[str, set] = {}  # hospital_id -> set of WebSockets
AMBULANCE_WS_ROOMS_ALL: set = set()  # all ambulance tracking clients


class AmbulanceUnit(BaseModel):
    unit_id: str
    call_sign: str
    type: str = "BLS"  # BLS | ALS | ICU
    hospital_id: Optional[str] = None  # home base
    status: str = "IDLE"  # IDLE | DISPATCHED | EN_ROUTE | ON_SCENE | TRANSPORTING | AT_HOSPITAL
    lat: float = 0.0
    lon: float = 0.0
    heading: Optional[float] = None
    speed_kmh: float = 0.0
    last_update: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    active_mission_id: Optional[str] = None
    crew: list[str] = Field(default_factory=list)
    equipment: list[str] = Field(default_factory=list)


class AmbulanceMission(BaseModel):
    mission_id: str
    unit_id: str
    hospital_id: str  # destination hospital
    origin: dict  # {lat, lon}
    destination: dict  # {lat, lon}
    patient_info: dict
    triage: dict
    status: str = "DISPATCHED"  # DISPATCHED | EN_ROUTE | ON_SCENE | TRANSPORTING | COMPLETED | CANCELLED
    created_at: str
    updated_at: str
    eta_min: Optional[float] = None
    geofence_triggered: list[str] = Field(default_factory=list)  # 5km, 2km, arrival


AMBULANCES: dict[str, AmbulanceUnit] = {}
MISSIONS: dict[str, AmbulanceMission] = {}


def _generate_unit_id() -> str:
    return f"AMB-{secrets.token_hex(4).upper()}"


def _generate_mission_id() -> str:
    return f"MIS-{int(time.time())}-{secrets.token_hex(3).upper()}"


async def _notify_ambulance_ws(hospital_id: str, event: str, data: dict) -> int:
    """Notify hospital-specific ambulance WebSocket room."""
    envelope = {"event": event, "ts": datetime.now(timezone.utc).isoformat(), "hospital_id": hospital_id, "data": data}
    sent = 0
    for ws in list(AMBULANCE_WS_ROOMS.get(hospital_id, set())):
        try:
            await ws.send_json(envelope)
            sent += 1
        except Exception:
            AMBULANCE_WS_ROOMS.setdefault(hospital_id, set()).discard(ws)
    
    # Also broadcast to global room
    for ws in list(AMBULANCE_WS_ROOMS_ALL):
        try:
            await ws.send_json(envelope)
            sent += 1
        except Exception:
            AMBULANCE_WS_ROOMS_ALL.discard(ws)
    return sent


async def _check_geofences(mission: AmbulanceMission, unit: AmbulanceUnit) -> list[str]:
    """Check if ambulance entered geofence zones."""
    from main import _haversine_km
    import math
    
    hospital = hd.get_hospital(mission.hospital_id)
    if not hospital:
        return []
    
    # Distance to hospital
    dist = _haversine_km(unit.lat, unit.lon, hospital.lat, hospital.lon)
    triggered = []
    
    if dist <= 0.5 and "arrival" not in mission.geofence_triggered:
        triggered.append("arrival")
    elif dist <= 2.0 and "2km" not in mission.geofence_triggered:
        triggered.append("2km")
    elif dist <= 5.0 and "5km" not in mission.geofence_triggered:
        triggered.append("5km")
    
    return triggered


async def register_ambulance(call_sign: str, type: str = "BLS", hospital_id: Optional[str] = None,
                            lat: float = 32.9910, lon: float = 74.9320) -> AmbulanceUnit:
    """Register a new ambulance unit."""
    unit = AmbulanceUnit(
        unit_id=_generate_unit_id(),
        call_sign=call_sign,
        type=type,
        hospital_id=hospital_id,
        status="IDLE",
        lat=lat,
        lon=lon
    )
    AMBULANCES[unit.unit_id] = unit
    log.info("ambulance | registered | unit_id=%s call_sign=%s", unit.unit_id, call_sign)
    return unit


async def update_location(unit_id: str, lat: float, lon: float, 
                         heading: Optional[float] = None, speed_kmh: float = 0) -> AmbulanceUnit:
    """Update ambulance GPS location (called by ambulance MDT/app)."""
    unit = AMBULANCES.get(unit_id)
    if not unit:
        raise ApiError(404, "NOT_FOUND", f"Ambulance {unit_id} not found")
    
    unit.lat = lat
    unit.lon = lon
    unit.heading = heading
    unit.speed_kmh = speed_kmh
    unit.last_update = datetime.now(timezone.utc).isoformat()
    
    # If on active mission, check geofences and update ETA
    if unit.active_mission_id:
        mission = MISSIONS.get(unit.active_mission_id)
        if mission and mission.status in ("DISPATCHED", "EN_ROUTE", "TRANSPORTING"):
            mission.status = "EN_ROUTE"
            triggered = await _check_geofences(mission, unit)
            if triggered:
                mission.geofence_triggered.extend(triggered)
                mission.updated_at = datetime.now(timezone.utc).isoformat()
                
                # Notify hospital of geofence events
                for zone in triggered:
                    await _notify_ambulance_ws(mission.hospital_id, "AMBULANCE_GEOFENCE", {
                        "mission_id": mission.mission_id,
                        "unit_id": unit_id,
                        "zone": zone,
                        "distance_km": round(_haversine_km(unit.lat, unit.lon, 
                            hd.get_hospital(mission.hospital_id).lat, 
                            hd.get_hospital(mission.hospital_id).lon), 2) if hd.get_hospital(mission.hospital_id) else 0,
                        "lat": lat,
                        "lon": lon,
                        "eta_min": mission.eta_min
                    })
                
                # If arrival, update hospital bed state
                if "arrival" in triggered:
                    await _notify_ambulance_ws(mission.hospital_id, "AMBULANCE_ARRIVED", {
                        "mission_id": mission.mission_id,
                        "unit_id": unit_id,
                        "patient": mission.patient_info,
                        "triage": mission.triage
                    })
    
    # Broadcast location update
    await _notify_ambulance_ws(unit.hospital_id or "ALL", "AMBULANCE_LOCATION", {
        "unit_id": unit_id,
        "call_sign": unit.call_sign,
        "lat": lat,
        "lon": lon,
        "heading": heading,
        "speed_kmh": speed_kmh,
        "status": unit.status,
        "mission_id": unit.active_mission_id
    })
    
    return unit


async def dispatch_ambulance(unit_id: str, hospital_id: str, origin: dict, destination: dict,
                            patient_info: dict, triage: dict, eta_min: float) -> AmbulanceMission:
    """Dispatch ambulance to a mission."""
    unit = AMBULANCES.get(unit_id)
    if not unit:
        raise ApiError(404, "NOT_FOUND", f"Ambulance {unit_id} not found")
    if unit.status != "IDLE":
        raise ApiError(409, "CONFLICT", f"Ambulance {unit_id} is not available (status: {unit.status})")
    
    mission = AmbulanceMission(
        mission_id=_generate_mission_id(),
        unit_id=unit_id,
        hospital_id=hospital_id,
        origin=origin,
        destination=destination,
        patient_info=patient_info,
        triage=triage,
        status="DISPATCHED",
        created_at=datetime.now(timezone.utc).isoformat(),
        updated_at=datetime.now(timezone.utc).isoformat(),
        eta_min=eta_min
    )
    
    unit.status = "DISPATCHED"
    unit.active_mission_id = mission.mission_id
    unit.last_update = datetime.now(timezone.utc).isoformat()
    
    MISSIONS[mission.mission_id] = mission
    
    await _notify_ambulance_ws(hospital_id, "AMBULANCE_DISPATCHED", {
        "mission_id": mission.mission_id,
        "unit_id": unit_id,
        "call_sign": unit.call_sign,
        "origin": origin,
        "destination": destination,
        "patient": patient_info,
        "triage": triage,
        "eta_min": eta_min
    })
    
    log.info("ambulance | dispatched | mission=%s unit=%s to_hospital=%s", mission.mission_id, unit_id, hospital_id)
    return mission


async def complete_mission(mission_id: str) -> AmbulanceMission:
    """Mark mission as completed."""
    mission = MISSIONS.get(mission_id)
    if not mission:
        raise ApiError(404, "NOT_FOUND", f"Mission {mission_id} not found")
    
    unit = AMBULANCES.get(mission.unit_id)
    if unit:
        unit.status = "IDLE"
        unit.active_mission_id = None
        unit.last_update = datetime.now(timezone.utc).isoformat()
    
    mission.status = "COMPLETED"
    mission.updated_at = datetime.now(timezone.utc).isoformat()
    
    await _notify_ambulance_ws(mission.hospital_id, "AMBULANCE_MISSION_COMPLETE", {
        "mission_id": mission_id,
        "unit_id": mission.unit_id
    })
    
    log.info("ambulance | completed | mission=%s", mission_id)
    return mission


async def cancel_mission(mission_id: str) -> AmbulanceMission:
    """Cancel a mission."""
    mission = MISSIONS.get(mission_id)
    if not mission:
        raise ApiError(404, "NOT_FOUND", f"Mission {mission_id} not found")
    
    unit = AMBULANCES.get(mission.unit_id)
    if unit:
        unit.status = "IDLE"
        unit.active_mission_id = None
        unit.last_update = datetime.now(timezone.utc).isoformat()
    
    mission.status = "CANCELLED"
    mission.updated_at = datetime.now(timezone.utc).isoformat()
    
    await _notify_ambulance_ws(mission.hospital_id, "AMBULANCE_MISSION_CANCELLED", {
        "mission_id": mission_id,
        "unit_id": mission.unit_id
    })
    
    log.info("ambulance | cancelled | mission=%s", mission_id)
    return mission


def get_ambulance(unit_id: str) -> Optional[AmbulanceUnit]:
    return AMBULANCES.get(unit_id)


def list_ambulances(hospital_id: Optional[str] = None, status: Optional[str] = None) -> list[AmbulanceUnit]:
    result = list(AMBULANCES.values())
    if hospital_id:
        result = [u for u in result if u.hospital_id == hospital_id]
    if status:
        result = [u for u in result if u.status == status]
    return result


def get_mission(mission_id: str) -> Optional[AmbulanceMission]:
    return MISSIONS.get(mission_id)


def get_active_missions(hospital_id: Optional[str] = None) -> list[AmbulanceMission]:
    result = [m for m in MISSIONS.values() if m.status in ("DISPATCHED", "EN_ROUTE", "ON_SCENE", "TRANSPORTING")]
    if hospital_id:
        result = [m for m in result if m.hospital_id == hospital_id]
    return result


async def ambulance_websocket(ws, hospital_id: str, token: str):
    """WebSocket for real-time ambulance tracking."""
    from main import _staff_identity, _token_from_request
    
    creds = _staff_identity(token)
    if creds is None:
        await ws.close(code=4401)
        return
    
    if hospital_id != "ALL" and not hd.get_hospital(hospital_id):
        await ws.close(code=4404)
        return
    
    await ws.accept()
    if hospital_id == "ALL":
        AMBULANCE_WS_ROOMS_ALL.add(ws)
    else:
        AMBULANCE_WS_ROOMS.setdefault(hospital_id, set()).add(ws)
    
    # Send current state
    active = [m.model_dump() for m in get_active_missions(hospital_id if hospital_id != "ALL" else None)]
    units = [u.model_dump() for u in list_ambulances(hospital_id if hospital_id != "ALL" else None)]
    await ws.send_json({"event": "CONNECTED", "hospital_id": hospital_id, "active_missions": active, "units": units})
    
    try:
        while True:
            msg = await ws.receive_text()
            if json.loads(msg).get("type") == "ping":
                await ws.send_json({"event": "PONG"})
    except Exception:
        pass
    finally:
        AMBULANCE_WS_ROOMS.get(hospital_id, set()).discard(ws)
        AMBULANCE_WS_ROOMS_ALL.discard(ws)


# Demo: seed a few ambulances
async def seed_demo_ambulances():
    """Seed demo ambulances for testing."""
    if not AMBULANCES:
        await register_ambulance("108-KATRA-01", "BLS", "H-KATRA-NSH", 32.9932, 74.9365)
        await register_ambulance("108-JAMMU-01", "ALS", "H-JAMMU-GMC", 32.7266, 74.8570)
        await register_ambulance("108-UDH-01", "BLS", "H-UDHAMPUR-DH", 32.9160, 75.1420)
        log.info("ambulance | demo units seeded")


if __name__ == "__main__":
    import asyncio
    async def test():
        await seed_demo_ambulances()
        print("Units:", list_ambulances())
    asyncio.run(test())