import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, AlertOctagon, BedDouble, Building2, Gauge, Map as MapIcon, RefreshCw, Send, Stethoscope, Wind } from 'lucide-react';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, Spinner, Tabs } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { useDocumentTitle } from '@/lib/hooks';
import { pct } from '@/lib/format';
import { useAnalyticsLive, useCommandScope, useDistrictOverview, useShortages, useStateOverview } from './_parts/data';
import { DistrictKpis, FullDetailLink } from './_parts/district';
import { DistrictSummaryTable } from './_parts/districtTable';
import type { StateOverview } from './_parts/types';
import {
  AvailabilityFigure, DataProvenance, IntegrationSummary, Kpi, LiveDot, nf, noFreshData, PageSkeleton,
  ReferralBreakdown, referralTotal, ResourceTable,
} from './_parts/ui';

export default function Overview() {
  const scope = useCommandScope();
  useAnalyticsLive();
  if (scope.stateLevel) return <StateView />;
  if (scope.districtOnly) return <DistrictOnlyView ids={scope.districtIds} />;
  return (
    <Card><EmptyState title="No analytics scope assigned">Your account does not have a state or district assignment. Ask a platform administrator to grant one.</EmptyState></Card>
  );
}

// ---------------------------------------------------------------- statewide
function StateView() {
  useDocumentTitle('State overview');
  const q = useStateOverview();
  return (
    <>
      <PageHeader eyebrow="Command centre · Jammu & Kashmir" title="State overview"
        description="Aggregated, hospital-reported capacity across all districts. No patient-identifiable information is shown."
        actions={<>
          <span className="self-center"><LiveDot /></span>
          <Link to="/command/map" className="inline-flex h-10 items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-card)] px-4 text-sm font-medium hover:bg-[var(--bg-card-subtle)]"><MapIcon className="size-4" aria-hidden />Capacity map</Link>
          <Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => q.refetch()} loading={q.isFetching && !q.isLoading}>Refresh</Button>
        </>} />
      {q.isLoading ? <PageSkeleton />
        : q.isError ? (
          q.error instanceof ApiError && q.error.status === 403
            ? <Alert tone="warning" title="Statewide figures are not available to your account">State-level analytics require a state authority role. Use the district pages for your assigned district.</Alert>
            : <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data && <StateBody data={q.data} />}
    </>
  );
}

function StateBody({ data }: { data: StateOverview }) {
  const find = (c: string) => data.resources.find((r) => r.resource_code === c);
  const icu = find('ICU_BED');
  const er = find('EMERGENCY_BED');
  const vent = find('VENTILATOR');
  const h = data.hospitals;
  const refs = referralTotal(data.referrals_24h);
  const resHint = (r: typeof icu) => (r ? `${r.hospitals_reporting} hospital${r.hospitals_reporting === 1 ? '' : 's'} fresh${r.hospitals_stale_or_unknown ? ` · ${r.hospitals_stale_or_unknown} stale / no data` : ''}` : 'Not tracked by any verified hospital');
  return (
    <div className="space-y-6">
      <DataProvenance generatedAt={data.generated_at} />
      <section aria-label="Key indicators" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Connected hospitals" icon={<Building2 className="size-4" />} value={`${h.verified} / ${h.total}`}
          hint={`${h.verified} verified of ${h.total} active on the platform`} />
        <Kpi label="ICU beds available" icon={<BedDouble className="size-4" />} value={<AvailabilityFigure resource={icu} size="lg" />} hint={resHint(icu)}
          tone={!noFreshData(icu) && icu!.available === 0 ? 'danger' : undefined} />
        <Kpi label="Emergency beds available" icon={<Activity className="size-4" />} value={<AvailabilityFigure resource={er} size="lg" />} hint={resHint(er)} />
        <Kpi label="Ventilators available" icon={<Wind className="size-4" />} value={<AvailabilityFigure resource={vent} size="lg" />} hint={resHint(vent)} />
        <Kpi label="Data freshness" icon={<Gauge className="size-4" />}
          value={data.data_freshness_pct === null ? <span className="text-lg text-[var(--text-faint)]">No tracked resources</span> : pct(data.data_freshness_pct)}
          tone={data.data_freshness_pct !== null && data.data_freshness_pct < 80 ? 'warning' : undefined}
          hint="Share of tracked resources reported inside their freshness window" />
        <Kpi label="Doctors on duty now" icon={<Stethoscope className="size-4" />} value={nf(data.doctors_on_duty)} hint="From duty rosters at verified hospitals" />
        <Kpi label="Hospitals not reporting" icon={<AlertOctagon className="size-4" />} value={nf(h.not_reporting)} tone={h.not_reporting > 0 ? 'warning' : undefined}
          hint={<><Link to="/command/reporting" className="text-[var(--primary)] hover:underline">{h.reporting_partially_stale} partially stale</Link> · {h.reporting_fresh} fully fresh</>} />
        <Kpi label="Referrals (last 24 h)" icon={<Send className="size-4" />} value={nf(refs)} hint={<ReferralBreakdown counts={data.referrals_24h} />} />
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Resource capacity by type" subtitle="Totals include fresh reports only. Occupancy = occupied ÷ operational capacity." />
          <ResourceTable resources={data.resources} />
        </Card>
        <div className="space-y-6">
          <ShortagePreview />
          <IntegrationSummary counts={data.integrations} />
        </div>
      </div>

      <Card>
        <CardHeader title="Districts" subtitle="Select a district for hospital-level reporting, resources and trends."
          actions={<Link to="/command/districts" className="text-sm font-medium text-[var(--primary)] hover:underline">Compare districts</Link>} />
        <DistrictSummaryTable rows={data.districts} />
      </Card>
    </div>
  );
}

function ShortagePreview() {
  const q = useShortages();
  const rows = q.data?.shortages.slice(0, 5) ?? [];
  return (
    <Card>
      <CardHeader title="Top shortages" subtitle={q.data ? `Critical resources at or below ${Math.round(q.data.threshold_ratio * 100)}% available` : undefined}
        actions={<Link to="/command/shortages" className="text-sm font-medium text-[var(--primary)] hover:underline">View all</Link>} />
      {q.isLoading ? <Spinner label="Loading shortages" />
        : q.isError ? <div className="p-4"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>
          : rows.length === 0 ? <EmptyState title="No shortages in fresh reports">{q.data?.no_data.length ? `${q.data.no_data.length} resource reports are stale or missing and are listed separately.` : undefined}</EmptyState>
            : (
              <ul className="divide-y divide-[var(--border)]">
                {rows.map((r) => (
                  <li key={`${r.hospital_id}-${r.resource_code}`} className="flex items-start justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--text-main)]">{r.resource} · {r.hospital}</p>
                      <p className="text-xs text-[var(--text-faint)]">{r.district} · {r.available} of {r.operational_capacity} available</p>
                    </div>
                    <Badge tone={r.severity === 'CRITICAL' ? 'danger' : 'warning'}>{r.severity === 'CRITICAL' ? 'None available' : 'Low'}</Badge>
                  </li>
                ))}
                {q.data!.shortages.length > rows.length && <li className="px-5 py-2.5 text-xs text-[var(--text-muted)]">+ {q.data!.shortages.length - rows.length} more</li>}
              </ul>
            )}
    </Card>
  );
}

// ---------------------------------------------------------------- district-only users
function DistrictOnlyView({ ids }: { ids: string[] }) {
  const [active, setActive] = useState(ids[0]);
  const q = useDistrictOverview(active);
  useDocumentTitle(q.data ? `${q.data.district.name} district overview` : 'District overview');
  return (
    <>
      <PageHeader eyebrow="Command centre · District" title={q.data ? `${q.data.district.name} district overview` : 'District overview'}
        description="Your account has district-level access. Figures are aggregated and hospital-reported; statewide views are available to state authorities."
        actions={<>
          <span className="self-center"><LiveDot /></span>
          <Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => q.refetch()} loading={q.isFetching && !q.isLoading}>Refresh</Button>
          <FullDetailLink id={active} />
        </>} />
      {ids.length > 1 && (
        <div className="mb-4"><DistrictTabs ids={ids} active={active} onChange={setActive} /></div>
      )}
      {q.isLoading ? <PageSkeleton />
        : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
          : q.data && (
            <div className="space-y-6">
              <DataProvenance generatedAt={q.data.generated_at} />
              <DistrictKpis data={q.data} />
              <div className="grid gap-6 xl:grid-cols-3">
                <Card className="xl:col-span-2">
                  <CardHeader title="Resource capacity by type" subtitle="Fresh reports only. Hospital-level detail is on the district page." />
                  <ResourceTable resources={q.data.resources} />
                </Card>
                <div className="space-y-6">
                  <ShortagePreview />
                  <IntegrationSummary counts={q.data.integrations} />
                </div>
              </div>
            </div>
          )}
    </>
  );
}

function DistrictTabs({ ids, active, onChange }: { ids: string[]; active: string; onChange: (id: string) => void }) {
  return <Tabs value={active} onChange={onChange} items={ids.map((id, i) => ({ value: id, label: <DistrictTabLabel id={id} index={i} /> }))} />;
}

function DistrictTabLabel({ id, index }: { id: string; index: number }) {
  const q = useDistrictOverview(id);
  return <>{q.data?.district.name ?? `District ${index + 1}`}</>;
}
