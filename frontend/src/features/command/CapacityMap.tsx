import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { LocateFixed, RefreshCw } from 'lucide-react';
import { Alert, Button, Card, CardHeader, Checkbox, DemoBadge, EmptyState, ErrorState, Field, PageHeader, Select, Table } from '@/components/ui';
import { useCatalogue, useDocumentTitle } from '@/lib/hooks';
import { humanize } from '@/lib/format';
import { useAllowedDistrictOverviews, useAnalyticsLive } from './_parts/data';
import { useResourceNames } from './_parts/district';
import type { HospitalDetailRow } from './_parts/types';
import { DataProvenance, formatAge, LiveDot, PageSkeleton, REPORTING_META, ReportingChip, reportingState, type ReportingState } from './_parts/ui';

// J&K centroid used before any hospital loads.
const DEFAULT_CENTER: L.LatLngExpression = [33.9, 75.1];

/** Marker style per state: colour, size, fill and outline pattern differ so state never depends on colour alone. */
const STYLE: Record<ReportingState, { radius: number; color: string; fill: string | null; weight: number; dash?: string; ring?: boolean }> = {
  SHORTAGE: { radius: 9, color: '#ffffff', fill: '#e11d48', weight: 2, ring: true },
  FRESH: { radius: 8, color: '#ffffff', fill: '#059669', weight: 2 },
  PARTIAL: { radius: 8, color: '#92400e', fill: '#f59e0b', weight: 2, dash: '3 2' },
  NOT_REPORTING: { radius: 8, color: '#475569', fill: null, weight: 2.5, dash: '3 3' },
  NOT_VERIFIED: { radius: 5, color: '#0284c7', fill: null, weight: 1.5 },
};
const LEGEND_ORDER: ReportingState[] = ['SHORTAGE', 'PARTIAL', 'NOT_REPORTING', 'FRESH', 'NOT_VERIFIED'];

interface MapRow extends HospitalDetailRow { district_id: string; district_name: string; state: ReportingState }

function LegendSwatch({ state }: { state: ReportingState }) {
  const s = STYLE[state];
  return (
    <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden className="shrink-0">
      {s.ring && <circle cx="15" cy="15" r="13" fill="none" stroke={s.fill ?? s.color} strokeWidth="2" />}
      <circle cx="15" cy="15" r={s.radius} fill={s.fill ?? 'transparent'} fillOpacity={s.fill ? 0.9 : 0}
        stroke={s.fill && s.color === '#ffffff' ? '#334155' : s.color} strokeWidth={s.weight} strokeDasharray={s.dash} />
    </svg>
  );
}

export default function CapacityMap() {
  useDocumentTitle('Capacity map');
  const navigate = useNavigate();
  const d = useAllowedDistrictOverviews();
  useAnalyticsLive();
  const cat = useCatalogue();
  const names = useResourceNames();
  const [district, setDistrict] = useState('');
  const [focus, setFocus] = useState('');
  const [showUnverified, setShowUnverified] = useState(true);

  const rows = useMemo<MapRow[]>(() => d.overviews.flatMap((o) => o.hospitals_detail.map((h) => ({
    ...h, district_id: o.district.id, district_name: o.district.name, state: reportingState(h, focus || undefined),
  }))), [d.overviews, focus]);
  const visible = useMemo(() => rows.filter((r) => (!district || r.district_id === district) && (showUnverified || r.state !== 'NOT_VERIFIED')), [rows, district, showUnverified]);
  const counts = LEGEND_ORDER.reduce((acc, s) => ({ ...acc, [s]: visible.filter((r) => r.state === s).length }), {} as Record<ReportingState, number>);
  const districtOptions = [...d.overviews].map((o) => o.district).sort((a, b) => a.name.localeCompare(b.name));
  const criticalTypes = (cat.data?.resource_types ?? []).filter((r) => r.is_critical);

  // ---------------------------------------------------------------- Leaflet lifecycle
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const markersRef = useRef(new Map<string, L.CircleMarker>());
  const fitKeyRef = useRef('');

  useEffect(() => {
    if (!containerRef.current) return;
    const map = L.map(containerRef.current, { center: DEFAULT_CENTER, zoom: 7, scrollWheelZoom: false });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; layerRef.current = null; };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    markersRef.current.clear();
    // Draw least severe first so shortages sit on top.
    const ordered = [...visible].sort((a, b) => LEGEND_ORDER.indexOf(b.state) - LEGEND_ORDER.indexOf(a.state));
    for (const h of ordered) {
      const s = STYLE[h.state];
      const ll: L.LatLngExpression = [h.location.lat, h.location.lon];
      if (s.ring) L.circleMarker(ll, { radius: s.radius + 6, color: s.fill!, weight: 2, fill: false, interactive: false }).addTo(layer);
      const m = L.circleMarker(ll, {
        radius: s.radius, color: s.color, weight: s.weight, dashArray: s.dash,
        fill: true, fillColor: s.fill ?? '#ffffff', fillOpacity: s.fill ? 0.9 : 0.6,
      });
      m.bindTooltip(`${h.name} — ${REPORTING_META[h.state].label}`, { direction: 'top', offset: [0, -8] });
      m.bindPopup(() => popupContent(h, names, focus, () => navigate(`/command/districts/${h.district_id}`)), { minWidth: 240, maxWidth: 300 });
      m.addTo(layer);
      markersRef.current.set(h.hospital_id, m);
    }
    // Fit to the visible set when the district filter or data scope changes (not on every live refresh).
    const key = `${district}|${showUnverified}|${visible.length > 0}`;
    if (visible.length && key !== fitKeyRef.current) {
      fitKeyRef.current = key;
      map.fitBounds(L.latLngBounds(visible.map((h) => [h.location.lat, h.location.lon] as L.LatLngTuple)), { padding: [40, 40], maxZoom: 12 });
    }
  }, [visible, names, focus, district, showUnverified, navigate]);

  const showOnMap = (id: string) => {
    const m = markersRef.current.get(id);
    if (!m || !mapRef.current) return;
    mapRef.current.setView(m.getLatLng(), Math.max(mapRef.current.getZoom(), 11));
    m.openPopup();
    containerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const initialLoading = d.isLoading && d.overviews.length === 0;

  return (
    <>
      <PageHeader eyebrow="Command centre" title="Capacity map"
        description="Hospital locations with their reporting state. Shortage markers reflect fresh hospital reports only; a hollow dashed marker means figures are unknown, not zero."
        actions={<>
          <span className="self-center"><LiveDot /></span>
          <Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={d.refetch}>Refresh</Button>
        </>} />
      {d.overviews.length === 0 && !d.isLoading && d.error ? <ErrorState error={d.error} onRetry={d.refetch} /> : (
        <div className="space-y-4">
          <DataProvenance generatedAt={d.generatedAt} />
          {d.failed > 0 && <Alert tone="warning" title={`${d.failed} district${d.failed === 1 ? '' : 's'} could not be loaded`}>Hospitals in those districts are not shown.</Alert>}
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-56"><Field label="District" htmlFor="map-district">
              <Select id="map-district" value={district} onChange={(e) => setDistrict(e.target.value)}>
                <option value="">All districts{districtOptions.length ? ` (${districtOptions.length})` : ''}</option>
                {districtOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </Select></Field></div>
            <div className="w-64"><Field label="Shortage focus" htmlFor="map-focus">
              <Select id="map-focus" value={focus} onChange={(e) => setFocus(e.target.value)}>
                <option value="">Any critical resource</option>
                {criticalTypes.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
              </Select></Field></div>
            <div className="pb-2"><Checkbox label="Show unverified hospitals" checked={showUnverified} onChange={(e) => setShowUnverified(e.target.checked)} /></div>
          </div>

          <div className="grid gap-4 xl:grid-cols-[1fr_280px]">
            <Card className="relative overflow-hidden">
              <div ref={containerRef} className="z-0 h-[480px] w-full sm:h-[560px]" role="region" aria-label="Map of hospitals. A list of the same hospitals follows the map." />
              {initialLoading && <div className="absolute inset-0 z-[500] grid place-items-center bg-[color-mix(in_srgb,var(--bg-card)_70%,transparent)]"><PageSkeletonInline /></div>}
            </Card>
            <Card as="div" className="h-fit">
              <CardHeader title="Legend" subtitle={focus ? `Shortage = ${names.get(focus) ?? humanize(focus)} at or below 10% available` : 'Shortage = any critical resource at or below 10% available'} />
              <ul className="space-y-1 p-3">
                {LEGEND_ORDER.filter((s) => showUnverified || s !== 'NOT_VERIFIED').map((s) => (
                  <li key={s} className="flex items-center gap-2.5 rounded-[var(--radius-sm)] px-2 py-1.5">
                    <LegendSwatch state={s} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[var(--text-main)]">{REPORTING_META[s].label}</p>
                      <p className="text-xs text-[var(--text-faint)]">{REPORTING_META[s].description}</p>
                    </div>
                    <span className="text-sm font-semibold tabular-nums" aria-label={`${counts[s]} hospitals`}>{counts[s]}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <Card>
            <CardHeader title="Hospitals on the map" subtitle={`${visible.length} hospital${visible.length === 1 ? '' : 's'} shown`} />
            {initialLoading ? <PageSkeleton /> : visible.length === 0 ? <EmptyState title="No hospitals match these filters" /> : (
              <Table>
                <thead><tr><th scope="col">Hospital</th><th scope="col">District</th><th scope="col">State</th><th scope="col">Last report</th><th scope="col">Shortages</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {[...visible].sort((a, b) => LEGEND_ORDER.indexOf(a.state) - LEGEND_ORDER.indexOf(b.state) || a.name.localeCompare(b.name)).map((h) => (
                    <tr key={h.hospital_id}>
                      <td><div className="flex flex-wrap items-center gap-1.5 font-medium">{h.name}<DemoBadge show={h.is_synthetic} /></div><div className="text-xs text-[var(--text-faint)]">{humanize(h.hospital_type)}</div></td>
                      <td className="text-[var(--text-muted)]">{h.district_name}</td>
                      <td><ReportingChip state={h.state} /></td>
                      <td className="whitespace-nowrap text-xs">{h.verification_status === 'VERIFIED' ? formatAge(h.last_report_minutes_ago) : 'Not tracked'}</td>
                      <td className="text-xs">{h.shortages.length ? h.shortages.map((c) => names.get(c) ?? humanize(c)).join(', ') : '—'}</td>
                      <td className="text-right"><Button size="sm" variant="ghost" icon={<LocateFixed className="size-4" aria-hidden />} onClick={() => showOnMap(h.hospital_id)}>Show on map</Button></td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

function PageSkeletonInline() {
  return <p className="rounded-[var(--radius-sm)] bg-[var(--bg-card)] px-3 py-2 text-sm text-[var(--text-muted)] shadow-[var(--shadow-sm)]">Loading hospitals…</p>;
}

/** Popup built from DOM nodes (textContent only) so hospital names can never inject markup. */
function popupContent(h: MapRow, names: Map<string, string>, focus: string, openDistrict: () => void): HTMLElement {
  const el = (tag: string, text?: string, style?: string) => {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (style) n.setAttribute('style', style);
    return n;
  };
  const root = el('div', undefined, 'font: 13px/1.45 Inter, system-ui, sans-serif; color: #0f172a;');
  root.appendChild(el('div', h.name, 'font-weight:600; font-size:14px; margin-bottom:2px;'));
  root.appendChild(el('div', `${h.district_name} · ${humanize(h.hospital_type)}${h.is_synthetic ? ' · Demo data' : ''}`, 'color:#64748b; font-size:12px; margin-bottom:6px;'));
  root.appendChild(el('div', `Status: ${REPORTING_META[h.state].label}`, 'font-weight:600;'));
  if (h.verification_status === 'VERIFIED') {
    root.appendChild(el('div', `Last report: ${formatAge(h.last_report_minutes_ago)}`));
    root.appendChild(el('div', `Resources: ${h.resources_fresh} fresh · ${h.resources_stale} stale`));
    const sh = focus ? h.shortages.filter((s) => s === focus) : h.shortages;
    root.appendChild(el('div', `Shortages: ${sh.length ? sh.map((c) => names.get(c) ?? humanize(c)).join(', ') : 'none flagged'}`));
  } else {
    root.appendChild(el('div', `Verification: ${humanize(h.verification_status)} — capacity not tracked`));
  }
  root.appendChild(el('div', 'Hospital-reported figures; confirm before acting.', 'color:#64748b; font-size:11px; margin-top:6px;'));
  const btn = el('button', 'Open district detail →', 'margin-top:8px; color:#0f766e; font-weight:600; background:none; border:0; padding:0; cursor:pointer;') as HTMLButtonElement;
  btn.type = 'button';
  btn.addEventListener('click', openDistrict);
  root.appendChild(btn);
  return root;
}
