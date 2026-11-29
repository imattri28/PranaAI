import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { leafletLayer } from 'protomaps-leaflet';

/** Offline vector basemap of J&K, built by scripts/prepare_maps.sh and served by the web container. */
export const OFFLINE_MAP_URL = '/maps/jk.pmtiles';
export const JK_CENTER: L.LatLngExpression = [33.45, 74.9];
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
  + ' · <a href="https://protomaps.com" target="_blank" rel="noopener">Protomaps</a>';
const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';

let offlineCheck: Promise<boolean> | null = null;

/** True when the offline J&K map is installed on this server (checked once per page load). */
export function offlineMapAvailable(): Promise<boolean> {
  offlineCheck ??= fetch(OFFLINE_MAP_URL, { method: 'HEAD' }).then((r) => r.ok).catch(() => false);
  return offlineCheck;
}

/**
 * Create a Leaflet map with the offline J&K basemap when installed (no external tile requests at all),
 * otherwise the public OpenStreetMap tiles.
 */
export function createMap(el: HTMLElement, opts: L.MapOptions = {}): L.Map {
  const map = L.map(el, { scrollWheelZoom: false, zoomControl: true, maxZoom: 18, ...opts }).setView(JK_CENTER, 8);
  void offlineMapAvailable().then((offline) => {
    if (!map.getContainer().isConnected) return;
    if (offline) {
      (leafletLayer({ url: OFFLINE_MAP_URL, flavor: 'light', lang: 'en', maxDataZoom: 14, attribution: ATTRIBUTION }) as unknown as L.Layer)
        .addTo(map);
    } else {
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: OSM_ATTRIBUTION }).addTo(map);
    }
  });
  return map;
}

export function cssVar(name: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export function numberedIcon(n: number | string, color: string, muted = false) {
  return L.divIcon({
    className: '',
    html: `<span style="display:grid;place-items:center;width:28px;height:28px;border-radius:9999px;background:${muted ? '#fff' : color};`
      + `color:${muted ? color : '#fff'};font:600 12px/1 system-ui,sans-serif;border:2px solid ${muted ? color : '#fff'};`
      + 'box-shadow:0 1px 4px rgba(0,0,0,.35)">' + String(n).replace(/[^0-9A-Za-z+]/g, '') + '</span>',
    iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14],
  });
}

export interface RouteInfo { source: 'osrm' | 'estimate'; distance_km: number; minutes: number; geometry: [number, number][] }

export function googleDirectionsUrl(from: { lat: number; lon: number } | null, to: { lat: number; lon: number }) {
  const p = new URLSearchParams({ api: '1', destination: `${to.lat},${to.lon}`, travelmode: 'driving' });
  if (from) p.set('origin', `${from.lat},${from.lon}`);
  return `https://www.google.com/maps/dir/?${p.toString()}`;
}

export function formatMinutes(m: number) {
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60); const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}
