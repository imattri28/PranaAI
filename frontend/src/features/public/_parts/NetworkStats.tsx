import clsx from 'clsx';
import type { ReactNode } from 'react';
import { BedDouble, Building2, Globe2, MapPinned } from 'lucide-react';
import { Freshness } from '@/components/ui';
import { fmt, minutesSince, type Overview } from './overview';

function Tile({ icon, label, value, suffix, children, className }:
  { icon: ReactNode; label: string; value: ReactNode; suffix?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={clsx('rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-card)] p-3.5 shadow-[var(--shadow-sm)] sm:p-4', className)}>
      <dt className="flex items-center gap-2 text-xs font-medium text-[var(--text-muted)]">
        <span className="hidden size-6 shrink-0 place-items-center rounded-md bg-[var(--primary-light)] text-[var(--primary-ink)] sm:grid">{icon}</span>
        {label}
      </dt>
      <dd className="mt-2">
        <span className="text-3xl font-semibold tracking-tight text-[var(--text-main)]">{value}</span>
        {suffix && <span className="ml-1 text-sm font-medium text-[var(--text-faint)]">{suffix}</span>}
        {children && <div className="mt-1 space-y-0.5 text-xs leading-snug text-[var(--text-faint)] max-sm:[&>span]:text-[11px] [&>span]:whitespace-nowrap">{children}</div>}
      </dd>
    </div>
  );
}

/** Four headline figures. The ICU figure always carries who reported it and how old it is. */
export function NetworkStats({ data }: { data: Overview }) {
  const { counts, icu_beds: icu } = data;
  const now = Date.now();
  const lastHour = data.hospitals.filter((h) => { const m = minutesSince(h.last_updated, now); return m !== null && m <= 60; }).length;
  const reporters = icu.hospitals_reporting;
  return (
    <dl className="grid grid-cols-2 gap-3">
      <Tile icon={<Building2 className="size-3.5" aria-hidden />} label="Hospitals connected" value={fmt(counts.connected_hospitals)}>
        <p>{lastHour > 0 ? `${fmt(lastHour)} reported in the last hour` : 'Verified before listing'}</p>
      </Tile>
      <Tile icon={<MapPinned className="size-3.5" aria-hidden />} label="Districts covered" value={fmt(counts.districts_covered)}
        suffix={`of ${fmt(counts.districts_total)}`}>
        <p>With at least one connected hospital</p>
      </Tile>
      <Tile icon={<BedDouble className="size-3.5" aria-hidden />} label="ICU beds reported free" value={icu.available === null ? '—' : fmt(icu.available)}>
        {icu.available === null ? <p>No current ICU reports</p> : (
          <>
            <p>Reported by {fmt(reporters)} {reporters === 1 ? 'hospital' : 'hospitals'}</p>
            <Freshness at={icu.latest_report_at} />
          </>
        )}
      </Tile>
      <Tile icon={<Globe2 className="size-3.5" aria-hidden />} label="OpenStreetMap listings" value={fmt(counts.osm_listed)}>
        <p>Real facilities · call before going</p>
      </Tile>
    </dl>
  );
}

export function NetworkStatsSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-[118px] animate-pulse rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-card)] p-4">
          <div className="h-3 w-2/3 rounded bg-[var(--bg-card-subtle)]" />
          <div className="mt-4 h-7 w-1/3 rounded bg-[var(--bg-card-subtle)]" />
          <div className="mt-3 h-2.5 w-3/4 rounded bg-[var(--bg-card-subtle)]" />
        </div>
      ))}
    </div>
  );
}
