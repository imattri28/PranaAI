import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { MatchResult } from '@/lib/types';

function cssVar(name: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';

/**
 * Leaflet map of ranked results. Uses divIcon / circleMarker (no image assets) and builds popups from DOM nodes
 * (textContent only) so hospital names can never inject markup.
 */
export function ResultsMap({ origin, results, onOpen }: {
  origin: { lat: number; lon: number; place: string };
  results: MatchResult[];
  onOpen: (hospitalId: string) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;

  useEffect(() => {
    if (!el.current) return;
    const map = L.map(el.current, { scrollWheelZoom: false, zoomControl: true }).setView([33.45, 74.9], 8);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: OSM_ATTRIBUTION }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; layerRef.current = null; };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const primary = cssVar('--primary', '#0f766e');
    const info = cssVar('--info', '#0284c7');

    L.circleMarker([origin.lat, origin.lon], { radius: 8, color: '#fff', weight: 3, fillColor: info, fillOpacity: 1 })
      .bindTooltip(origin.place, { direction: 'top' }).addTo(layer);

    const points: L.LatLngExpression[] = [[origin.lat, origin.lon]];
    results.forEach((r, i) => {
      const { lat, lon } = r.hospital.location;
      points.push([lat, lon]);
      const icon = L.divIcon({
        className: '',
        html: `<span style="display:grid;place-items:center;width:28px;height:28px;border-radius:9999px;background:${primary};color:#fff;font:600 12px/1 system-ui,sans-serif;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35)">${i + 1}</span>`,
        iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14],
      });
      const box = document.createElement('div');
      box.style.minWidth = '180px';
      const name = document.createElement('strong');
      name.textContent = r.hospital.name;
      const meta = document.createElement('div');
      meta.style.cssText = 'font-size:12px;margin:4px 0 8px;opacity:.8';
      meta.textContent = `${r.distance_km} km away · about ${r.estimated_travel_minutes} min by road (estimate)`;
      const open = document.createElement('button');
      open.type = 'button';
      open.textContent = 'View hospital';
      open.style.cssText = `background:${primary};color:#fff;border:0;border-radius:6px;padding:6px 10px;font-size:12px;font-weight:600;cursor:pointer`;
      open.addEventListener('click', () => openRef.current(r.hospital.id));
      box.append(name, meta, open);
      L.marker([lat, lon], { icon, title: `${i + 1}. ${r.hospital.name}`, alt: r.hospital.name, keyboard: true })
        .bindPopup(box).addTo(layer);
    });
    if (points.length > 1) map.fitBounds(L.latLngBounds(points), { padding: [32, 32], maxZoom: 12 });
    else map.setView([origin.lat, origin.lon], 10);
  }, [origin.lat, origin.lon, origin.place, results]);

  return (
    <div className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)]">
      <div ref={el} className="h-[420px] w-full bg-[var(--bg-card-subtle)]" role="region" aria-label="Map of suggested hospitals" />
      <p className="border-t border-[var(--border)] bg-[var(--bg-card)] px-3 py-2 text-xs text-[var(--text-faint)]">
        Blue dot: your search location. Numbers match the order in the list. Travel times are straight-line estimates adjusted for hill roads.
      </p>
    </div>
  );
}
