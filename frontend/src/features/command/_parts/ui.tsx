import clsx from 'clsx';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertOctagon, CheckCircle2, Clock, HelpCircle, Info, PlugZap, ShieldQuestion } from 'lucide-react';
import { Badge, Card, CardHeader, EmptyState, Table } from '@/components/ui';
import { dateTime, humanize, time, timeAgo } from '@/lib/format';
import type { DistrictRow, HospitalDetailRow, IntegrationCounts, ReferralCounts, ResourceAggregate } from './types';

// ---------------------------------------------------------------- provenance
/** Every command-centre view states when figures were generated and that they are hospital-reported. */
export function DataProvenance({ generatedAt, extra }: { generatedAt: string | null | undefined; extra?: ReactNode }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-faint)]">
      <Info className="size-3.5" aria-hidden />
      <span>
        {generatedAt ? <>Generated <time dateTime={generatedAt} title={dateTime(generatedAt)}>{time(generatedAt)}</time> ({timeAgo(generatedAt)})</> : 'Loading figures'}
        {' · '}Hospital-reported, aggregated figures. Stale or missing reports are excluded from totals and listed separately.
      </span>
      {extra}
    </p>
  );
}

export function LiveDot() {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--stable-ink)]">
      <span className="size-2 rounded-full bg-[var(--stable)] [animation:pulse-soft_2s_ease-in-out_infinite]" aria-hidden />
      Live
    </span>
  );
}

// ---------------------------------------------------------------- numbers
export function nf(n: number | null | undefined): string {
  return n === null || n === undefined ? '—' : n.toLocaleString('en-IN');
}

export function formatAge(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return 'Never reported';
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h} h${m ? ` ${m} min` : ''} ago`;
  }
  const d = Math.floor(minutes / 1440);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

/** True when no hospital currently provides a fresh figure for this resource. */
export function noFreshData(r: ResourceAggregate | undefined): boolean {
  return !r || r.hospitals_reporting === 0;
}

/** "16 of 147" — or an explicit "No current data" so missing reports never read as zero. */
export function AvailabilityFigure({ resource, size = 'md' }: { resource: ResourceAggregate | undefined; size?: 'md' | 'lg' }) {
  if (noFreshData(resource)) {
    return <span className={clsx('inline-flex items-center gap-1 font-medium text-[var(--text-faint)]', size === 'lg' ? 'text-lg' : 'text-sm')}><HelpCircle className="size-4" aria-hidden />No current data</span>;
  }
  const r = resource!;
  return (
    <span className="tabular-nums">
      <span className={clsx('font-semibold', size === 'lg' ? 'text-2xl' : 'text-sm', r.available === 0 ? 'text-[var(--critical-ink)]' : 'text-[var(--text-main)]')}>{nf(r.available)}</span>
      <span className={clsx('text-[var(--text-muted)]', size === 'lg' ? 'text-base' : 'text-sm')}> of {nf(r.operational_capacity)}</span>
    </span>
  );
}

export function OccupancyBar({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-xs text-[var(--text-faint)]">No current data</span>;
  const tone = pct >= 90 ? 'var(--critical)' : pct >= 75 ? 'var(--urgent)' : 'var(--stable)';
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-[var(--bg-card-subtle)]" role="img" aria-label={`${Math.round(pct)}% occupied`}>
        <div className="h-full rounded-full" style={{ width: `${Math.min(100, pct)}%`, background: tone }} />
      </div>
      <span className="text-xs tabular-nums text-[var(--text-muted)]">{Math.round(pct)}%</span>
    </div>
  );
}

// ---------------------------------------------------------------- KPI tile
export function Kpi({ label, value, hint, tone, icon }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'danger' | 'warning'; icon?: ReactNode }) {
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-[var(--text-faint)]">{label}</p>
        {icon && <span className="text-[var(--text-faint)]" aria-hidden>{icon}</span>}
      </div>
      <div className={clsx('mt-1.5 text-2xl font-semibold tabular-nums', tone === 'danger' ? 'text-[var(--critical-ink)]' : tone === 'warning' ? 'text-[var(--urgent-ink)]' : 'text-[var(--text-main)]')}>{value}</div>
      {hint && <div className="mt-1 text-xs text-[var(--text-muted)]">{hint}</div>}
    </Card>
  );
}

// ---------------------------------------------------------------- resource table
export function ResourceTable({ resources }: { resources: ResourceAggregate[] }) {
  if (resources.length === 0) {
    return <EmptyState title="No resources tracked yet">Verified hospitals in this area have not declared any bed or equipment inventory.</EmptyState>;
  }
  return (
    <Table>
      <thead>
        <tr>
          <th scope="col">Resource</th>
          <th scope="col" className="text-right">Available</th>
          <th scope="col" className="text-right">Occupied</th>
          <th scope="col" className="text-right">Reserved</th>
          <th scope="col" className="text-right">Operational</th>
          <th scope="col">Occupancy</th>
          <th scope="col">Reporting hospitals</th>
        </tr>
      </thead>
      <tbody>
        {resources.map((r) => {
          const none = noFreshData(r);
          return (
            <tr key={r.resource_code}>
              <td>
                <div className="font-medium text-[var(--text-main)]">{r.name}</div>
                <div className="mt-0.5 flex gap-1.5 text-xs text-[var(--text-faint)]">
                  {r.category === 'BED' ? 'Bed' : 'Equipment'}{r.is_critical && <Badge tone="primary">Critical</Badge>}
                </div>
              </td>
              {none ? (
                <td colSpan={4} className="text-right text-sm text-[var(--text-faint)]">No current data — all reports stale or missing</td>
              ) : (
                <>
                  <td className={clsx('text-right font-semibold tabular-nums', r.available === 0 && 'text-[var(--critical-ink)]')}>{nf(r.available)}{r.available === 0 && <span className="sr-only"> (none available)</span>}</td>
                  <td className="text-right tabular-nums">{nf(r.occupied)}</td>
                  <td className="text-right tabular-nums">{nf(r.reserved)}</td>
                  <td className="text-right tabular-nums">{nf(r.operational_capacity)}</td>
                </>
              )}
              <td><OccupancyBar pct={none ? null : r.occupancy_pct} /></td>
              <td className="text-xs">
                <span className="text-[var(--text-main)]">{r.hospitals_reporting} fresh</span>
                {r.hospitals_stale_or_unknown > 0 && <span className="ml-1.5 text-[var(--urgent-ink)]">· {r.hospitals_stale_or_unknown} stale / no data</span>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}

// ---------------------------------------------------------------- integrations
const HEALTH_META: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info'; order: number; hint: string }> = {
  SILENT: { label: 'Silent', tone: 'danger', order: 0, hint: 'No successful sync for over 6× the expected interval' },
  DELAYED: { label: 'Delayed', tone: 'warning', order: 1, hint: 'Last sync between 2× and 6× the expected interval' },
  NEVER_CONNECTED: { label: 'Never connected', tone: 'neutral', order: 2, hint: 'Key issued but no successful sync yet' },
  HEALTHY: { label: 'Healthy', tone: 'success', order: 3, hint: 'Syncing within 2× the expected interval' },
  REVOKED: { label: 'Revoked', tone: 'neutral', order: 4, hint: 'Key revoked by the hospital' },
};

export function healthMeta(h: string) {
  return HEALTH_META[h] ?? { label: humanize(h), tone: 'neutral' as const, order: 5, hint: '' };
}

export function IntegrationHealthBadge({ health }: { health: string }) {
  const m = healthMeta(health);
  const Icon = m.tone === 'success' ? CheckCircle2 : m.tone === 'danger' ? AlertOctagon : m.tone === 'warning' ? Clock : PlugZap;
  return <Badge tone={m.tone} icon={<Icon className="size-3.5" aria-hidden />}>{m.label}</Badge>;
}

export function IntegrationSummary({ counts, title = 'Hospital system integrations' }: { counts: IntegrationCounts; title?: string }) {
  const entries = Object.entries(counts).sort((a, b) => healthMeta(a[0]).order - healthMeta(b[0]).order);
  const total = entries.reduce((s, [, n]) => s + n, 0);
  return (
    <Card>
      <CardHeader title={title} subtitle={total ? `${total} API / HMIS connection${total === 1 ? '' : 's'} at verified hospitals` : undefined} />
      {total === 0 ? (
        <EmptyState title="No integrations registered" icon={<PlugZap className="size-7" aria-hidden />}>
          Hospitals in this area currently update capacity through the staff portal or file uploads.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {entries.map(([h, n]) => (
            <li key={h} className="flex items-center justify-between gap-3 px-5 py-3">
              <div className="min-w-0">
                <IntegrationHealthBadge health={h} />
                <p className="mt-1 text-xs text-[var(--text-faint)]">{healthMeta(h).hint}</p>
              </div>
              <span className="text-lg font-semibold tabular-nums">{n}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- referrals
const REFERRAL_ORDER = ['SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED', 'DECLINED', 'EXPIRED', 'CANCELLED'];
const REFERRAL_TONE: Record<string, 'info' | 'primary' | 'success' | 'danger' | 'neutral' | 'warning'> = {
  SUBMITTED: 'info', ACKNOWLEDGED: 'primary', CONFIRMED: 'success', DECLINED: 'danger', EXPIRED: 'warning', CANCELLED: 'neutral',
};

export function referralTotal(c: ReferralCounts) {
  return Object.values(c).reduce((s, n) => s + n, 0);
}

export function ReferralBreakdown({ counts }: { counts: ReferralCounts }) {
  const keys = REFERRAL_ORDER.filter((k) => counts[k]).concat(Object.keys(counts).filter((k) => !REFERRAL_ORDER.includes(k)));
  if (keys.length === 0) return <span>No referral requests in the last 24 hours</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {keys.map((k) => <Badge key={k} tone={REFERRAL_TONE[k] ?? 'neutral'}>{counts[k]} {humanize(k).toLowerCase()}</Badge>)}
    </span>
  );
}

// ---------------------------------------------------------------- hospital reporting state
export type ReportingState = 'SHORTAGE' | 'FRESH' | 'PARTIAL' | 'NOT_REPORTING' | 'NOT_VERIFIED';

export const REPORTING_META: Record<ReportingState, { label: string; tone: 'danger' | 'success' | 'warning' | 'neutral' | 'info'; description: string }> = {
  SHORTAGE: { label: 'Critical shortage', tone: 'danger', description: 'Fresh reports show a critical resource at or below the shortage threshold' },
  FRESH: { label: 'Reporting fresh', tone: 'success', description: 'All tracked resources reported within their freshness window' },
  PARTIAL: { label: 'Partially stale', tone: 'warning', description: 'Some resources are reported fresh, others are out of date' },
  NOT_REPORTING: { label: 'Stale / not reporting', tone: 'neutral', description: 'No resource has a fresh report — figures are unknown, not zero' },
  NOT_VERIFIED: { label: 'Not verified', tone: 'info', description: 'Not yet verified; capacity is not tracked' },
};

export function reportingState(h: HospitalDetailRow, focus?: string): ReportingState {
  if (h.verification_status !== 'VERIFIED') return 'NOT_VERIFIED';
  if (h.resources_fresh === 0) return 'NOT_REPORTING';
  const shortages = focus ? h.shortages.filter((s) => s === focus) : h.shortages;
  if (shortages.length > 0) return 'SHORTAGE';
  if (h.resources_stale > 0) return 'PARTIAL';
  return 'FRESH';
}

export function ReportingChip({ state }: { state: ReportingState }) {
  const m = REPORTING_META[state];
  const Icon = state === 'SHORTAGE' ? AlertOctagon : state === 'FRESH' ? CheckCircle2 : state === 'PARTIAL' ? Clock : state === 'NOT_VERIFIED' ? ShieldQuestion : HelpCircle;
  return <Badge tone={m.tone} icon={<Icon className="size-3.5" aria-hidden />}>{m.label}</Badge>;
}

export function VerificationBadge({ status }: { status: string }) {
  const tone = status === 'VERIFIED' ? 'success' : status === 'REJECTED' || status === 'SUSPENDED' ? 'danger' : status === 'UNDER_REVIEW' ? 'info' : 'warning';
  return <Badge tone={tone}>{humanize(status)}</Badge>;
}

export function ShortageCodes({ codes, names }: { codes: string[]; names: Map<string, string> }) {
  if (codes.length === 0) return <span className="text-xs text-[var(--text-faint)]">None flagged</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {codes.map((c) => <Badge key={c} tone="danger">{names.get(c) ?? humanize(c)}</Badge>)}
    </span>
  );
}

export function DistrictLink({ id, children }: { id: string; children: ReactNode }) {
  return <Link to={`/command/districts/${id}`} className="font-medium text-[var(--primary)] hover:underline">{children}</Link>;
}

export function PageSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-24 animate-pulse rounded-[var(--radius-md)] bg-[var(--bg-card-subtle)]" />)}
      </div>
      <div className="h-64 animate-pulse rounded-[var(--radius-md)] bg-[var(--bg-card-subtle)]" />
    </div>
  );
}

// ---------------------------------------------------------------- district ICU cell
export function IcuCell({ d }: { d: DistrictRow }) {
  if (d.hospitals_verified === 0) return <span className="text-xs text-[var(--text-faint)]">No verified hospitals</span>;
  if (d.icu_available === null) return <span className="text-xs text-[var(--text-faint)]">ICU not tracked</span>;
  if (!d.icu_operational) return <span className="text-xs text-[var(--urgent-ink)]">No fresh ICU capacity reported</span>;
  return <span className="tabular-nums"><span className={`font-semibold ${d.icu_available === 0 ? 'text-[var(--critical-ink)]' : ''}`}>{d.icu_available}</span><span className="text-[var(--text-muted)]"> of {d.icu_operational}</span></span>;
}
