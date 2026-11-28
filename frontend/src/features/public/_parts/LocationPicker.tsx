import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';

/**
 * Click-to-place map for a facility's coordinates. The pin is a circleMarker (no image assets). The parent owns
 * the value; `focus` re-centres the map (e.g. when a district is chosen) without moving the pin.
 */
export function LocationPicker({ value, onChange, focus, label }: {
  value: { lat: number; lon: number } | null;
  onChange: (v: { lat: number; lon: number }) => void;
  focus: { lat: number; lon: number; zoom?: number } | null;
  label: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const pinRef = useRef<L.CircleMarker | null>(null);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;

  useEffect(() => {
    if (!el.current) return;
    const map = L.map(el.current, { scrollWheelZoom: false }).setView([33.45, 74.9], 7);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: OSM_ATTRIBUTION }).addTo(map);
    map.on('click', (e: L.LeafletMouseEvent) => changeRef.current({ lat: +e.latlng.lat.toFixed(6), lon: +e.latlng.lng.toFixed(6) }));
    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; pinRef.current = null; };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!value) { pinRef.current?.remove(); pinRef.current = null; return; }
    const color = getComputedStyle(document.documentElement).getPropertyValue('--critical').trim() || '#e11d48';
    if (!pinRef.current) {
      pinRef.current = L.circleMarker([value.lat, value.lon], { radius: 9, color: '#fff', weight: 3, fillColor: color, fillOpacity: 1 }).addTo(map);
    } else {
      pinRef.current.setLatLng([value.lat, value.lon]);
    }
    if (!map.getBounds().contains([value.lat, value.lon])) map.setView([value.lat, value.lon], Math.max(map.getZoom(), 13));
  }, [value]);

  useEffect(() => {
    if (focus && mapRef.current) mapRef.current.setView([focus.lat, focus.lon], focus.zoom ?? 11);
  }, [focus]);

  return (
    <div className="overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border)]">
      <div ref={el} className="h-72 w-full bg-[var(--bg-card-subtle)]" role="application" aria-label={label} />
    </div>
  );
}
