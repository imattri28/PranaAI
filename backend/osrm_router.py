"""OSRM self-hosted road routing for mountain-aware travel times.

Phase 2: Replaces straight-line haversine with actual road-following routes.
Falls back to haversine if OSRM is unavailable.
"""
from __future__ import annotations

import logging
import os
from typing import Optional

import httpx

from main import _haversine_km, BASE_SPEED_KMH

log = logging.getLogger("prana.osrm_router")

OSRM_URL = os.getenv("OSRM_URL", "").strip().rstrip("/")  # empty = use haversine directly
OSRM_PROFILE = os.getenv("OSRM_PROFILE", "car")  # car, bike, foot
OSRM_TIMEOUT = float(os.getenv("OSRM_TIMEOUT", "3.0"))


async def get_road_route(
    origin_lat: float, origin_lon: float,
    dest_lat: float, dest_lon: float,
    gradient_pct: float = 0.0
) -> dict:
    """Get road-following route from OSRM.
    
    Returns:
    {
        "distance_km": float,
        "duration_min": float,
        "geometry": [[lat, lon], ...],  # decoded polyline
        "source": "osrm" | "haversine_fallback"
    }
    """
    if not OSRM_URL:
        return _haversine_fallback(origin_lat, origin_lon, dest_lat, dest_lon, gradient_pct)
    
    try:
        url = f"{OSRM_URL}/route/v1/{OSRM_PROFILE}/{origin_lon},{origin_lat};{dest_lon},{dest_lat}"
        params = {
            "overview": "full",
            "geometries": "polyline",
            "steps": "false",
            "annotations": "false"
        }
        
        async with httpx.AsyncClient(timeout=OSRM_TIMEOUT) as client:
            resp = await client.get(url, params=params)
            resp.raise_for_status()
            data = resp.json()
        
        if data.get("code") != "Ok" or not data.get("routes"):
            return _haversine_fallback(origin_lat, origin_lon, dest_lat, dest_lon, gradient_pct)
        
        route = data["routes"][0]
        distance_km = route["distance"] / 1000.0
        duration_min = route["duration"] / 60.0
        
        # Apply gradient adjustment for mountain roads
        eff_speed = max(15.0, BASE_SPEED_KMH * (1 - 0.015 * gradient_pct))
        adjusted_duration = distance_km / eff_speed * 60.0
        
        # Decode polyline geometry
        geometry = _decode_polyline(route["geometry"])
        
        return {
            "distance_km": round(distance_km, 1),
            "duration_min": round(adjusted_duration, 1),
            "geometry": geometry,
            "source": "osrm"
        }
    
    except Exception as e:
        log.warning("osrm | error | %s | fallback to haversine", e)
        return _haversine_fallback(origin_lat, origin_lon, dest_lat, dest_lon, gradient_pct)


def _haversine_fallback(
    origin_lat: float, origin_lon: float,
    dest_lat: float, dest_lon: float,
    gradient_pct: float
) -> dict:
    """Haversine-based fallback (current implementation)."""
    from main import _haversine_km, _travel
    dist = _haversine_km(origin_lat, origin_lon, dest_lat, dest_lon) * 1.35  # ROAD_FACTOR
    duration = _travel(dist, gradient_pct)
    return {
        "distance_km": round(dist, 1),
        "duration_min": round(duration, 1),
        "geometry": [[origin_lat, origin_lon], [dest_lat, dest_lon]],
        "source": "haversine_fallback"
    }


def _decode_polyline(encoded: str) -> list[list[float]]:
    """Decode Google polyline algorithm to [lat, lon] pairs."""
    coords = []
    index = 0
    lat = 0
    lon = 0
    
    while index < len(encoded):
        for coord in (lat, lon):
            shift = 0
            result = 0
            while True:
                b = ord(encoded[index]) - 63
                index += 1
                result |= (b & 0x1f) << shift
                shift += 5
                if b < 0x20:
                    break
            if coord == lat:
                lat += ~(result >> 1) if (result & 1) else (result >> 1)
            else:
                lon += ~(result >> 1) if (result & 1) else (result >> 1)
        coords.append([lat / 1e5, lon / 1e5])
    
    return coords


async def get_route_matrix(
    origins: list[tuple[float, float]],
    destinations: list[tuple[float, float]]
) -> list[list[dict]]:
    """Get travel time matrix for multiple origins/destinations.
    Used for batch routing in triage."""
    if not OSRM_URL:
        return [[_haversine_fallback(o[0], o[1], d[0], d[1], 0) for d in destinations] for o in origins]
    
    # OSRM table service for batch queries
    coords = ";".join(f"{lon},{lat}" for lat, lon in origins + destinations)
    url = f"{OSRM_URL}/table/v1/{OSRM_PROFILE}/{coords}"
    params = {"sources": ";".join(str(i) for i in range(len(origins))),
              "destinations": ";".join(str(len(origins) + i) for i in range(len(destinations))),
              "annotations": "duration,distance"}
    
    try:
        async with httpx.AsyncClient(timeout=OSRM_TIMEOUT) as client:
            resp = await client.get(url, params=params)
            resp.raise_for_status()
            data = resp.json()
        
        if data.get("code") != "Ok":
            return [[_haversine_fallback(o[0], o[1], d[0], d[1], 0) for d in destinations] for o in origins]
        
        durations = data.get("durations", [])
        distances = data.get("distances", [])
        
        result = []
        for i in range(len(origins)):
            row = []
            for j in range(len(destinations)):
                dur_min = (durations[i][j] or 0) / 60.0
                dist_km = (distances[i][j] or 0) / 1000.0
                row.append({
                    "distance_km": round(dist_km * 1.35, 1),
                    "duration_min": round(dur_min, 1),
                    "geometry": [[origins[i][0], origins[i][1]], [destinations[j][0], destinations[j][1]]],
                    "source": "osrm_matrix"
                })
            result.append(row)
        return result
    
    except Exception as e:
        log.warning("osrm_matrix | error | %s | fallback", e)
        return [[_haversine_fallback(o[0], o[1], d[0], d[1], 0) for d in destinations] for o in origins]


async def check_osrm_health() -> bool:
    """Check if OSRM server is reachable."""
    if not OSRM_URL:
        return False
    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            resp = await client.get(f"{OSRM_URL}/route/v1/{OSRM_PROFILE}/0,0;0,0")
            return resp.status_code == 200
    except Exception:
        return False


if __name__ == "__main__":
    import asyncio
    async def test():
        r = await get_road_route(32.9910, 74.9320, 33.0168, 74.9555, 5.0)
        print(r)
        h = await check_osrm_health()
        print("OSRM healthy:", h)
    asyncio.run(test())