import clsx from 'clsx';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { UseQueryResult } from '@tanstack/react-query';
import { Activity, ArrowRight, BedDouble, Radio } from 'lucide-react';
import { EmptyState, ErrorState, Freshness, StatusChip } from '@/components/ui';
import type { Overview, OverviewUpdate } from './overview';

const SHOWN = 6;

/** Small pulsing "live" marker; always paired with a text label by the caller. */
export function LiveDot({ className }: { className?: string }) {
  return (
    <span className={clsx('relative inline-flex size-2 shrink-0', className)} aria-hidden>
      <span className="absolute inline-flex size-full animate-ping rounded-full bg-[var(--primary)] opacity-60 motion-reduce:hidden" />
      <span className="relative inline-flex size-2 rounded-full bg-[var(--primary)]" />
    </span>
  );
}

const keyOf = (u: OverviewUpdate) => `${u.hospital.id}:${u.resource_code}:${u.reported_at}`;

export function LiveFeed({ query }: { query: UseQueryResult<Overview> }) {
  const items = query.data?.updates.slice(0, SHOWN) ?? [];
  // Rows that arrive on a refresh slide in; the first render does not animate.
  const seen = useRef<Set<string> | null>(null);
  const previous = seen.current;
  useEffect(() => {
    if (query.data) seen.current = new Set(query.data.updates.map(keyOf));
  }, [query.data]);

  return (
    <section aria-labelledby="live-feed" className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg-card)] shadow-[var(--shadow-sm)]">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4 sm:px-6">
        <div>
          <h2 id="live-feed" className="flex items-center gap-2.5 text-lg font-semibold tracking-tight text-[var(--text-main)]">
            <LiveDot />Live from hospitals
          </h2>
          <p className="mt-0.5 text-sm text-[var(--text-muted)]">The latest reports, refreshed every 30 seconds.</p>
        </div>
        <Link to="/network" className="inline-flex items-center gap-1 rounded-md text-sm font-medium text-[var(--primary)] hover:underline">
          All hospitals <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>

      {query.isPending ? (
        <ul className="divide-y divide-[var(--border)]" aria-label="Loading latest reports">
          {Array.from({ length: 4 }, (_, i) => (
            <li key={i} className="flex animate-pulse items-center gap-4 px-5 py-4 sm:px-6">
              <span className="size-9 shrink-0 rounded-[var(--radius-sm)] bg-[var(--bg-card-subtle)]" />
              <span className="flex-1 space-y-2"><span className="block h-3 w-1/2 rounded bg-[var(--bg-card-subtle)]" /><span className="block h-2.5 w-1/3 rounded bg-[var(--bg-card-subtle)]" /></span>
              <span className="h-5 w-28 rounded-full bg-[var(--bg-card-subtle)]" />
            </li>
          ))}
        </ul>
      ) : query.isError ? (
        <div className="p-5"><ErrorState error={query.error} onRetry={() => query.refetch()} /></div>
      ) : items.length === 0 ? (
        <EmptyState icon={<Radio className="size-8" aria-hidden />} title="No reports yet">
          Updates appear here as soon as a connected hospital reports its beds or equipment.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {items.map((u, i) => {
            const Icon = u.category === 'EQUIPMENT' ? Activity : BedDouble;
            const isNew = previous !== null && !previous.has(keyOf(u));
            return (
              <li key={keyOf(u)} className={clsx('flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 sm:flex-nowrap sm:px-6', i >= 4 && 'max-sm:hidden', isNew && 'animate-[fadeUp_0.6s_ease-out]')}>
                <span className="grid size-9 shrink-0 place-items-center rounded-[var(--radius-sm)] bg-[var(--bg-card-subtle)] text-[var(--text-muted)]">
                  <Icon className="size-4.5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <Link to={`/hospitals/${u.hospital.id}`} className="block truncate text-sm font-medium text-[var(--text-main)] hover:text-[var(--primary)] hover:underline">
                    {u.hospital.name}
                  </Link>
                  <p className="truncate text-xs text-[var(--text-muted)]">{u.name} · {u.hospital.district}</p>
                </div>
                <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 pl-13 sm:w-auto sm:flex-col sm:items-end sm:pl-0">
                  <StatusChip status={u.status} available={u.available} />
                  <Freshness at={u.reported_at} source={u.source} thresholdMinutes={u.freshness_threshold_minutes} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="border-t border-[var(--border)] px-5 py-3 text-xs text-[var(--text-faint)] sm:px-6">
        Reported by each hospital. Availability is not a booking: confirm with the hospital before you travel.
      </p>
    </section>
  );
}
