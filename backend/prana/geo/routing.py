"""Road routing on the J&K OpenStreetMap network (self-hosted OSRM), with an honest fallback.

* ``table`` gives road travel time/distance from one origin to many hospitals in one request (used for ranking).
* ``route`` gives the road geometry for drawing on the map.
OSRM assumes free-flowing traffic; hill roads, checkpoints and weather are slower, so durations are multiplied by
``ROUTE_TIME_FACTOR`` and always presented as estimates. When OSRM is unreachable, or a point is not near any
road it knows, we fall back to a straight-line estimate and say so (``source = "estimate"``).
"""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass

import httpx

from ..core.config import get_settings

log = logging.getLogger("prana.routing")

ROAD_FACTOR = 1.35      # straight line -> road distance in hill terrain (fallback only)
FALLBACK_SPEED_KMH = 35.0
MAX_SNAP_METERS = 2000  # a point further than this from any road is treated as unroutable


@dataclass
class Leg:
    distance_km: float
    minutes: int
    source: str  # "osrm" | "estimate"


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def estimate(lat1: float, lon1: float, lat2: float, lon2: float) -> Leg:
    km = haversine_km(lat1, lon1, lat2, lon2) * ROAD_FACTOR
    return Leg(round(km, 1), int(math.ceil(km / FALLBACK_SPEED_KMH * 60)), "estimate")


def _base() -> str | None:
    url = (get_settings().osrm_url or "").strip().rstrip("/")
    return url or None


def table(origin: tuple[float, float], dests: list[tuple[float, float]]) -> list[Leg]:
    """Road legs from origin (lat, lon) to each destination. Never raises."""
    if not dests:
        return []
    base = _base()
    if base:
        coords = ";".join(f"{lon:.6f},{lat:.6f}" for lat, lon in [origin, *dests])
        try:
            r = httpx.get(f"{base}/table/v1/driving/{coords}", timeout=get_settings().osrm_timeout_seconds,
                          params={"sources": "0", "annotations": "duration,distance"})
            data = r.json()
            if data.get("code") == "Ok":
                factor = get_settings().route_time_factor
                snaps = [w.get("distance", 0) for w in data.get("destinations", [])]
                origin_ok = (data.get("sources") or [{}])[0].get("distance", 0) <= MAX_SNAP_METERS
                out = []
                for i, (lat, lon) in enumerate(dests):
                    dur, dist = data["durations"][0][i + 1], data["distances"][0][i + 1]
                    if origin_ok and dur is not None and dist is not None and snaps[i + 1] <= MAX_SNAP_METERS:
                        out.append(Leg(round(dist / 1000, 1), int(math.ceil(dur * factor / 60)), "osrm"))
                    else:
                        out.append(estimate(origin[0], origin[1], lat, lon))
                return out
        except (httpx.HTTPError, ValueError, KeyError, IndexError) as exc:
            log.warning("osrm_table_failed", extra={"error": str(exc)[:200]})
    return [estimate(origin[0], origin[1], lat, lon) for lat, lon in dests]


def route(origin: tuple[float, float], dest: tuple[float, float]) -> dict:
    """Road route geometry as [[lat, lon], ...] plus distance/time. Never raises."""
    base = _base()
    if base:
        try:
            r = httpx.get(f"{base}/route/v1/driving/{origin[1]:.6f},{origin[0]:.6f};{dest[1]:.6f},{dest[0]:.6f}",
                          timeout=get_settings().osrm_timeout_seconds,
                          params={"overview": "full", "geometries": "geojson", "steps": "false"})
            data = r.json()
            if data.get("code") == "Ok" and data.get("routes"):
                snaps = [w.get("distance", 0) for w in data.get("waypoints", [])]
                if all(s <= MAX_SNAP_METERS for s in snaps):
                    rt = data["routes"][0]
                    return {"source": "osrm", "distance_km": round(rt["distance"] / 1000, 1),
                            "minutes": int(math.ceil(rt["duration"] * get_settings().route_time_factor / 60)),
                            "geometry": [[round(lat, 5), round(lon, 5)] for lon, lat in rt["geometry"]["coordinates"]]}
        except (httpx.HTTPError, ValueError, KeyError, IndexError) as exc:
            log.warning("osrm_route_failed", extra={"error": str(exc)[:200]})
    leg = estimate(origin[0], origin[1], dest[0], dest[1])
    return {"source": "estimate", "distance_km": leg.distance_km, "minutes": leg.minutes,
            "geometry": [[origin[0], origin[1]], [dest[0], dest[1]]]}
