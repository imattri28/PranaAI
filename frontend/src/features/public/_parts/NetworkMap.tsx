import clsx from 'clsx';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Freshness } from '@/components/ui';
import { timeAgo } from '@/lib/format';
import { typeLabel } from './labels';
import { fmt, minutesSince, RECENT_MINUTES, type Overview, type OverviewHospital } from './overview';

/**
 * Dot map of Jammu & Kashmir drawn only from data points: connected hospitals and OpenStreetMap listings.
 * Deliberately no district or state boundary lines — the dots form the shape.
 * Equirectangular projection with cos(latitude) scaling; town names and graticule labels are an HTML overlay
 * so text stays crisp and legible at every size.
 */

const BASE = { s: 32.27, n: 34.66, w: 73.65, e: 76.2 };
const OUTER = { s: 31.5, n: 35.5, w: 72.5, e: 77.5 }; // anything outside is not drawn
const UNITS = 400; // SVG units per degree of latitude

type Side = 'left' | 'right' | 'top';
type Via = 'pointer' | 'touch' | 'key';
const TOWNS: { name: string; lat: number; lon: number; side: Side }[] = [
  { name: 'Kupwara', lat: 34.526, lon: 74.255, side: 'left' },
  { name: 'Baramulla', lat: 34.198, lon: 74.364, side: 'left' },
  { name: 'Srinagar', lat: 34.084, lon: 74.797, side: 'right' },
  { name: 'Anantnag', lat: 33.731, lon: 75.149, side: 'right' },
  { name: 'Kishtwar', lat: 33.312, lon: 75.766, side: 'top' },
  { name: 'Rajouri', lat: 33.378, lon: 74.315, side: 'left' },
  { name: 'Doda', lat: 33.146, lon: 75.548, side: 'right' },
  { name: 'Udhampur', lat: 32.916, lon: 75.142, side: 'right' },
  { name: 'Jammu', lat: 32.727, lon: 74.857, side: 'left' },
  { name: 'Kathua', lat: 32.386, lon: 75.517, side: 'left' },
];

const inside = (lat: number, lon: number) => lat >= OUTER.s && lat <= OUTER.n && lon >= OUTER.w && lon <= OUTER.e;

function frame(points: [number, number][]) {
  let { s, n, w, e } = BASE;
  for (const [lat, lon] of points) {
    if (!inside(lat, lon)) continue;
    s = Math.min(s, lat - 0.05); n = Math.max(n, lat + 0.05);
    w = Math.min(w, lon - 0.05); e = Math.max(e, lon + 0.05);
  }
  const k = Math.cos((((s + n) / 2) * Math.PI) / 180);
  const width = (e - w) * k * UNITS;
  const height = (n - s) * UNITS;
  const xy = (lat: number, lon: number): [number, number] => [(lon - w) * k * UNITS, (n - lat) * UNITS];
  const pct = (lat: number, lon: number) => {
    const [x, y] = xy(lat, lon);
    return { x: (x / width) * 100, y: (y / height) * 100 };
  };
  return { width, height, xy, pct, s, n, w, e };
}

/** Screen pixels per SVG unit, so dots keep a constant on-screen size at every width. */
function useScale(ref: RefObject<HTMLDivElement | null>, width: number) {
  const [scale, setScale] = useState(0.6);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => el.clientWidth && setScale(el.clientWidth / width);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, width]);
  return scale;
}

export function NetworkMap({ data }: { data: Overview }) {
  const navigate = useNavigate();
  const wrap = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<{ id: string; via: Via } | null>(null);
  const lastPointer = useRef<string>('mouse');

  const hospitals = useMemo(() => data.hospitals.filter((h) => inside(h.lat, h.lon)), [data.hospitals]);
  const listings = useMemo(() => data.listings.filter(([lat, lon]) => inside(lat, lon)), [data.listings]);
  const f = useMemo(() => frame([...listings, ...hospitals.map((h) => [h.lat, h.lon] as [number, number])]),
    [listings, hospitals]);
  const scale = useScale(wrap, f.width);
  const px = (v: number) => v / scale; // screen px -> SVG units

  const now = Date.now();
  const isRecent = (h: OverviewHospital) => {
    const m = minutesSince(h.last_updated, now);
    return m !== null && m <= RECENT_MINUTES;
  };
  const recent = hospitals.filter(isRecent).length;
  const current = hospitals.find((h) => h.id === active?.id) ?? null;

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const n = hospitals.length;
    if (!n) return;
    const i = hospitals.findIndex((h) => h.id === active?.id);
    let next: number;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = i < 0 ? 0 : (i + 1) % n;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = i < 0 ? n - 1 : (i - 1 + n) % n;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = n - 1;
    else if (e.key === 'Enter' && i >= 0) { navigate(`/hospitals/${hospitals[i].id}`); return; }
    else if (e.key === 'Escape') { setActive(null); return; }
    else return;
    e.preventDefault();
    setActive({ id: hospitals[next].id, via: 'key' });
  };

  const lats = [33, 34].filter((v) => v > f.s && v < f.n);
  const lons = [74, 75, 76].filter((v) => v > f.w && v < f.e);

  return (
    <div>
      <div
        ref={wrap}
        tabIndex={0}
        role="group"
        aria-roledescription="map"
        aria-label={`Map of ${hospitals.length} connected hospitals and ${listings.length} OpenStreetMap listings across Jammu and Kashmir`}
        aria-describedby="network-map-help"
        onKeyDown={onKey}
        onBlur={() => active?.via === 'key' && setActive(null)}
        className="relative rounded-[var(--radius-md)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--primary)]"
      >
        <p id="network-map-help" className="sr-only">Use the arrow keys to move between connected hospitals and Enter to open one.</p>
        <svg viewBox={`0 0 ${f.width.toFixed(1)} ${f.height.toFixed(1)}`} className="block h-auto w-full select-none" aria-hidden
          onClick={() => active?.via === 'touch' && setActive(null)}>
          <style>{`
            .pn-ping{transform-box:fill-box;transform-origin:center;opacity:0;animation:pn-ping 3.6s cubic-bezier(.2,.6,.35,1) infinite}
            @keyframes pn-ping{0%{transform:scale(1);opacity:.6}70%,100%{transform:scale(3.4);opacity:0}}
            @media (prefers-reduced-motion: reduce){.pn-ping{animation:none!important;transform:scale(1.8);opacity:.35}}
          `}</style>
          <defs>
            <radialGradient id="pn-glow" cx="45%" cy="35%" r="65%">
              <stop offset="0%" style={{ stopColor: 'var(--primary)', stopOpacity: 0.1 }} />
              <stop offset="100%" style={{ stopColor: 'var(--primary)', stopOpacity: 0 }} />
            </radialGradient>
          </defs>
          <rect width={f.width} height={f.height} fill="url(#pn-glow)" />

          {/* Graticule: straight lines of latitude and longitude, not boundaries. */}
          <g className="stroke-[var(--border-hover)]" strokeWidth={px(1)} strokeDasharray={`${px(2)} ${px(5)}`} opacity={0.7}>
            {lats.map((lat) => { const y = f.xy(lat, f.w)[1]; return <line key={`lat${lat}`} x1={0} x2={f.width} y1={y} y2={y} />; })}
            {lons.map((lon) => { const x = f.xy(f.n, lon)[0]; return <line key={`lon${lon}`} x1={x} x2={x} y1={0} y2={f.height} />; })}
          </g>

          {/* OpenStreetMap listings: faint, but enough of them to give the territory its shape. */}
          <g className="fill-[var(--text-faint)]" opacity={0.5}>
            {listings.map(([lat, lon], i) => { const [x, y] = f.xy(lat, lon); return <circle key={i} cx={x} cy={y} r={px(2.4)} />; })}
          </g>

          {/* Connected hospitals: pulse (recent reports), then the core dot with a surface ring. */}
          <g>
            {hospitals.map((h, i) => {
              if (!isRecent(h)) return null;
              const [x, y] = f.xy(h.lat, h.lon);
              return <circle key={`ping${h.id}`} cx={x} cy={y} r={px(5)} className="pn-ping fill-[var(--primary)] stroke-[var(--primary)]" fillOpacity={0.12} strokeWidth={px(1)}
                style={{ animationDelay: `${((i * 1.37) % 3.6).toFixed(2)}s` }} />;
            })}
            {hospitals.map((h) => {
              const [x, y] = f.xy(h.lat, h.lon);
              const on = h.id === active?.id;
              return <circle key={`core${h.id}`} cx={x} cy={y} r={px(on ? 7 : 5)} strokeWidth={px(2)}
                className={clsx('stroke-[var(--bg-card)]', on ? 'fill-[var(--primary-dark)]' : 'fill-[var(--primary)]')} />;
            })}
            {current && (() => { const [x, y] = f.xy(current.lat, current.lon); return <circle cx={x} cy={y} r={px(11)} className="fill-none stroke-[var(--primary)]" strokeWidth={px(1.5)} />; })()}
          </g>

          {/* Hit targets, larger than the marks. */}
          <g fill="transparent">
            {hospitals.map((h) => {
              const [x, y] = f.xy(h.lat, h.lon);
              return <circle key={`hit${h.id}`} cx={x} cy={y} r={px(14)} className="cursor-pointer"
                onPointerDown={(e) => { lastPointer.current = e.pointerType; }}
                onPointerEnter={(e) => e.pointerType === 'mouse' && setActive({ id: h.id, via: 'pointer' })}
                onPointerLeave={(e) => e.pointerType === 'mouse' && setActive((a) => (a?.via === 'pointer' && a.id === h.id ? null : a))}
                onClick={(e) => {
                  e.stopPropagation();
                  // Touch: the first tap shows details, a second tap on the same hospital opens it.
                  if (lastPointer.current === 'touch' && active?.id !== h.id) setActive({ id: h.id, via: 'touch' });
                  else navigate(`/hospitals/${h.id}`);
                  lastPointer.current = 'mouse';
                }} />;
            })}
          </g>
        </svg>

        {/* Town names and graticule labels. */}
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          {TOWNS.filter((t) => t.lat > f.s && t.lat < f.n && t.lon > f.w && t.lon < f.e).map((t) => {
            const { x, y } = f.pct(t.lat, t.lon);
            const shift = t.side === 'left' ? 'translate(calc(-100% - 9px), -50%)' : t.side === 'right' ? 'translate(9px, -50%)' : 'translate(-50%, calc(-100% - 8px))';
            return (
              <span key={t.name} style={{ left: `${x}%`, top: `${y}%`, transform: shift }}
                className="absolute whitespace-nowrap text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)] sm:text-[11px] [text-shadow:0_0_3px_var(--bg-card),0_0_3px_var(--bg-card),0_0_6px_var(--bg-card)]">
                {t.name}
              </span>
            );
          })}
          {lats.map((lat) => (
            <span key={`l${lat}`} style={{ top: `${f.pct(lat, f.w).y}%` }} className="absolute left-1 -translate-y-[115%] text-[10px] tabular-nums text-[var(--text-faint)]">{lat}°N</span>
          ))}
          {lons.map((lon) => (
            <span key={`o${lon}`} style={{ left: `${f.pct(f.n, lon).x}%` }} className="absolute bottom-0.5 -translate-x-[calc(100%+4px)] text-[10px] tabular-nums text-[var(--text-faint)]">{lon}°E</span>
          ))}
        </div>

        {current && active && <MapTooltip h={current} at={f.pct(current.lat, current.lon)} via={active.via} />}
        <p className="sr-only" aria-live="polite">
          {current && active?.via === 'key'
            ? `${current.name}, ${typeLabel(current.hospital_type)}, ${current.district}. ${current.last_updated ? `Updated ${timeAgo(current.last_updated)}.` : 'No reports yet.'}`
            : ''}
        </p>
      </div>

      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-[var(--text-muted)]" aria-label="Map legend">
        <li className="flex items-center gap-2">
          <svg viewBox="0 0 16 16" className="size-4" aria-hidden><circle cx="8" cy="8" r="4.5" className="fill-[var(--primary)] stroke-[var(--bg-card)]" strokeWidth={1.5} /></svg>
          Connected to Prana AI <span className="font-semibold text-[var(--text-main)]">{fmt(hospitals.length)}</span>
        </li>
        <li className="flex items-center gap-2">
          <svg viewBox="0 0 16 16" className="size-4" aria-hidden><circle cx="8" cy="8" r="7" className="fill-[var(--primary)] stroke-[var(--primary)]" fillOpacity={0.12} strokeOpacity={0.5} strokeWidth={1} /><circle cx="8" cy="8" r="3.5" className="fill-[var(--primary)]" /></svg>
          Reported in the last {RECENT_MINUTES} min <span className="font-semibold text-[var(--text-main)]">{fmt(recent)}</span>
        </li>
        <li className="flex items-center gap-2">
          <svg viewBox="0 0 16 16" className="size-4" aria-hidden><circle cx="8" cy="8" r="2.4" className="fill-[var(--text-faint)]" opacity={0.6} /></svg>
          Listed on OpenStreetMap, not connected <span className="font-semibold text-[var(--text-main)]">{fmt(listings.length)}</span>
        </li>
      </ul>
    </div>
  );
}

const OPEN_HINT: Record<Via, string> = { pointer: 'Click to open profile', touch: 'Tap again to open profile', key: 'Press Enter to open profile' };

function MapTooltip({ h, at, via }: { h: OverviewHospital; at: { x: number; y: number }; via: Via }) {
  const below = at.y < 24;
  const tx = at.x < 28 ? '-14%' : at.x > 72 ? '-86%' : '-50%';
  const ty = below ? '16px' : 'calc(-100% - 16px)';
  return (
    <div role="tooltip" style={{ left: `${at.x}%`, top: `${at.y}%`, transform: `translate(${tx}, ${ty})` }}
      className="pointer-events-none absolute z-10 w-max max-w-[240px] rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2.5 shadow-[var(--shadow-lg)]">
      <p className="text-sm font-semibold leading-snug text-[var(--text-main)]">{h.name}</p>
      <p className="mt-0.5 text-xs text-[var(--text-muted)]">{typeLabel(h.hospital_type)} · {h.district}</p>
      <div className="mt-1.5">{h.last_updated ? <Freshness at={h.last_updated} /> : <span className="text-xs text-[var(--text-faint)]">No reports yet</span>}</div>
      <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-[var(--primary)]">{OPEN_HINT[via]} <ArrowRight className="size-3" aria-hidden /></p>
    </div>
  );
}
