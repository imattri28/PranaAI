import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Navigation } from 'lucide-react';
import { get, qs } from '@/lib/api';
import type { DirectoryFacility, MatchResult } from '@/lib/types';
import { createMap, cssVar, formatMinutes, googleDirectionsUrl, numberedIcon, type RouteInfo } from '@/components/map/basemap';

export interface MapTarget { id: string; name: string; lat: number; lon: number }

export function useRoute(origin: { lat: number; lon: number } | null, to: { lat: number; lon: number } | null) {
  return useQuery({
    queryKey: ['route', origin?.lat, origin?.lon, to?.lat, to?.lon], enabled: !!origin && !!to, staleTime: 10 * 60_000,
    queryFn: () => get<RouteInfo>(`/route${qs({ from_lat: origin!.lat, from_lon: origin!.lon, to_lat: to!.lat, to_lon: to!.lon })}`, { auth: false }),
  });
}

/**
 * Map of suggested hospitals with the road route to the selected one. Popups are built from DOM nodes
 * (textContent only) so names can never inject markup.
 */
export function ResultsMap({ origin, results, directory = [], selected, onSelect, onOpen, height = 440 }: {
  origin: { lat: number; lon: number; place: string };
  results: MatchResult[];
  directory?: DirectoryFacility[];
  selected: MapTarget | null;
  onSelect: (t: MapTarget) => void;
  onOpen?: (hospitalId: string) => void;
  height?: number;
}) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markers = useRef<L.LayerGroup | null>(null);
  const routeLayer = useRef<L.LayerGroup | null>(null);
  const cbs = useRef({ onSelect, onOpen });
  cbs.current = { onSelect, onOpen };
  const route = useRoute(origin, selected);

  useEffect(() => {
    if (!el.current) return;
    const map = createMap(el.current);
    routeLayer.current = L.layerGroup().addTo(map);
    markers.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    // Stop any running zoom/pan animation first: removing a map mid-animation makes Leaflet throw.
    return () => { map.stop(); map.off(); map.remove(); mapRef.current = null; };
  }, []);

  useEffect(() => {
    const map = mapRef.current; const layer = markers.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const primary = cssVar('--primary', '#0f766e');
    const info = cssVar('--info', '#0284c7');
    const muted = cssVar('--text-muted', '#475569');
    L.circleMarker([origin.lat, origin.lon], { radius: 8, color: '#fff', weight: 3, fillColor: info, fillOpacity: 1 })
      .bindTooltip(origin.place, { direction: 'top' }).addTo(layer);
    const points: L.LatLngExpression[] = [[origin.lat, origin.lon]];

    const popup = (title: string, meta: string, actions: [string, () => void][]) => {
      const box = document.createElement('div');
      box.style.minWidth = '190px';
      const name = document.createElement('strong'); name.textContent = title;
      const m = document.createElement('div'); m.style.cssText = 'font-size:12px;margin:4px 0 8px;opacity:.8'; m.textContent = meta;
      box.append(name, m);
      for (const [label, fn] of actions) {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = label;
        b.style.cssText = `background:${primary};color:#fff;border:0;border-radius:6px;padding:6px 10px;font-size:12px;font-weight:600;cursor:pointer;margin-right:6px`;
        b.addEventListener('click', fn);
        box.append(b);
      }
      return box;
    };

    results.forEach((r, i) => {
      const { lat, lon } = r.hospital.location;
      points.push([lat, lon]);
      const t = { id: r.hospital.id, name: r.hospital.name, lat, lon };
      L.marker([lat, lon], { icon: numberedIcon(i + 1, primary), title: `${i + 1}. ${r.hospital.name}`, keyboard: true })
        .bindPopup(popup(r.hospital.name, `About ${formatMinutes(r.estimated_travel_minutes)} by road · on Prana AI`, [
          ['Show route', () => cbs.current.onSelect(t)],
          ...(cbs.current.onOpen ? [['Details', () => cbs.current.onOpen!(r.hospital.id)] as [string, () => void]] : []),
        ])).addTo(layer);
    });
    directory.forEach((d) => {
      points.push([d.location.lat, d.location.lon]);
      const t = { id: d.id, name: d.name, lat: d.location.lat, lon: d.location.lon };
      L.marker([d.location.lat, d.location.lon], { icon: numberedIcon('+', muted, true), title: d.name, keyboard: true })
        .bindPopup(popup(d.name, `About ${formatMinutes(d.estimated_travel_minutes)} by road · not on Prana AI, no live availability`,
          [['Show route', () => cbs.current.onSelect(t)]])).addTo(layer);
    });
    if (points.length > 1) map.fitBounds(L.latLngBounds(points), { padding: [32, 32], maxZoom: 13, animate: false });
    else map.setView([origin.lat, origin.lon], 11, { animate: false });
  }, [origin.lat, origin.lon, origin.place, results, directory]);

  useEffect(() => {
    const map = mapRef.current; const layer = routeLayer.current;
    if (!map || !layer) return;
    layer.clearLayers();
    if (!route.data) return;
    const line = L.polyline(route.data.geometry, {
      color: cssVar('--primary', '#0f766e'), weight: 5, opacity: 0.85,
      dashArray: route.data.source === 'osrm' ? undefined : '8 8',
    }).addTo(layer);
    map.fitBounds(line.getBounds(), { padding: [40, 40], maxZoom: 14 });
  }, [route.data]);

  return (
    <div className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)]">
      <div ref={el} style={{ height }} className="w-full bg-[var(--bg-card-subtle)]" role="region" aria-label="Map of suggested hospitals" />
      <div className="space-y-1 border-t border-[var(--border)] bg-[var(--bg-card)] px-3 py-2 text-xs text-[var(--text-muted)]" aria-live="polite">
        {selected && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[var(--text-main)]">
            <Navigation className="size-4 text-[var(--primary)]" aria-hidden />
            <strong>{selected.name}</strong>
            {route.isPending ? <span className="text-[var(--text-muted)]">Finding the road route…</span>
              : route.data ? (
                <span>{route.data.distance_km} km · about {formatMinutes(route.data.minutes)}
                  <span className="text-xs text-[var(--text-faint)]"> ({route.data.source === 'osrm' ? 'road route, hill-adjusted estimate' : 'straight-line estimate — road routing unavailable'})</span>
                </span>
              ) : <span className="text-[var(--critical-ink)]">Route unavailable</span>}
            <a href={googleDirectionsUrl(origin, selected)} target="_blank" rel="noopener" className="inline-flex items-center gap-1 font-medium text-[var(--primary)] hover:underline">
              Turn-by-turn directions<ExternalLink className="size-3.5" aria-hidden />
            </a>
          </p>
        )}
        <p>Blue dot: your location. Numbered: hospitals on Prana AI (in list order). “+”: other hospitals from OpenStreetMap — not connected, no live availability. Tap a marker to show the route.</p>
      </div>
    </div>
  );
}
