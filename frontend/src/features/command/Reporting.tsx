import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Alert, Button, Card, CardHeader, DemoBadge, EmptyState, ErrorState, PageHeader, Table, Tabs } from '@/components/ui';
import { useDocumentTitle } from '@/lib/hooks';
import { useAllowedDistrictOverviews, useAnalyticsLive } from './_parts/data';
import { SortHeader, useSort } from './_parts/sort';
import type { HospitalDetailRow, IntegrationCounts } from './_parts/types';
import {
  DataProvenance, DistrictLink, formatAge, IntegrationSummary, Kpi, LiveDot, PageSkeleton, ReportingChip, reportingState,
  type ReportingState,
} from './_parts/ui';

interface Row extends HospitalDetailRow { district_id: string; district_name: string; state: ReportingState }
type Filter = 'ALL' | 'NOT_REPORTING' | 'PARTIAL' | 'FRESH';
type Key = 'name' | 'district' | 'age' | 'fresh' | 'stale' | 'state';
const STATE_ORDER: Record<ReportingState, number> = { NOT_REPORTING: 0, PARTIAL: 1, SHORTAGE: 2, FRESH: 3, NOT_VERIFIED: 4 };

export default function Reporting() {
  useDocumentTitle('Reporting health');
  const d = useAllowedDistrictOverviews();
  useAnalyticsLive();
  const [filter, setFilter] = useState<Filter>('ALL');

  const { rows, integrations } = useMemo(() => {
    const rows: Row[] = d.overviews.flatMap((o) => o.hospitals_detail
      .filter((h) => h.verification_status === 'VERIFIED')
      .map((h) => ({ ...h, district_id: o.district.id, district_name: o.district.name, state: reportingState(h) })));
    const integrations: IntegrationCounts = {};
    d.overviews.forEach((o) => Object.entries(o.integrations).forEach(([k, n]) => { integrations[k] = (integrations[k] ?? 0) + n; }));
    return { rows, integrations };
  }, [d.overviews]);

  const counts = {
    total: rows.length,
    notReporting: rows.filter((r) => r.state === 'NOT_REPORTING').length,
    never: rows.filter((r) => r.last_report_minutes_ago === null).length,
    partial: rows.filter((r) => r.resources_fresh > 0 && r.resources_stale > 0).length,
    fresh: rows.filter((r) => r.resources_stale === 0 && r.resources_fresh > 0).length,
    staleResources: rows.reduce((s, r) => s + r.resources_stale, 0),
  };
  const filtered = rows.filter((r) => filter === 'ALL'
    || (filter === 'NOT_REPORTING' && r.state === 'NOT_REPORTING')
    || (filter === 'PARTIAL' && r.resources_fresh > 0 && r.resources_stale > 0)
    || (filter === 'FRESH' && r.resources_fresh > 0 && r.resources_stale === 0));
  const { sorted, sort, toggle } = useSort<Row, Key>(filtered, {
    name: (r) => r.name, district: (r) => r.district_name,
    age: (r) => r.last_report_minutes_ago ?? Number.MAX_SAFE_INTEGER, // never reported = oldest
    fresh: (r) => r.resources_fresh, stale: (r) => r.resources_stale, state: (r) => STATE_ORDER[r.state],
  }, { key: 'age', dir: 'desc' });

  return (
    <>
      <PageHeader eyebrow="Command centre" title="Reporting health"
        description="How recently each verified hospital has reported capacity. A resource is stale once its report is older than its freshness window; stale figures are excluded from all totals."
        actions={<>
          <span className="self-center"><LiveDot /></span>
          <Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={d.refetch}>Refresh</Button>
        </>} />
      {d.isLoading && d.overviews.length === 0 ? <PageSkeleton />
        : d.overviews.length === 0 && d.error ? <ErrorState error={d.error} onRetry={d.refetch} />
          : (
            <div className="space-y-6">
              <DataProvenance generatedAt={d.generatedAt} />
              {d.failed > 0 && <Alert tone="warning" title={`${d.failed} district${d.failed === 1 ? '' : 's'} could not be loaded`} action={<Button size="sm" variant="secondary" onClick={d.refetch}>Retry</Button>}>Figures below exclude those districts.</Alert>}
              <section aria-label="Reporting summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Kpi label="Verified hospitals" value={counts.total} hint={`Across ${d.overviews.length} district${d.overviews.length === 1 ? '' : 's'}`} />
                <Kpi label="Fully fresh" value={counts.fresh} hint="Every tracked resource inside its window" />
                <Kpi label="Partially stale" value={counts.partial} tone={counts.partial ? 'warning' : undefined} hint={`${counts.staleResources} stale resource report${counts.staleResources === 1 ? '' : 's'} in total`} />
                <Kpi label="Not reporting" value={counts.notReporting} tone={counts.notReporting ? 'danger' : undefined} hint={`${counts.never} never reported`} />
              </section>
              <div className="grid gap-6 xl:grid-cols-3">
                <Card className="xl:col-span-2">
                  <CardHeader title="Hospitals by last report" subtitle="Sorted oldest first by default. Click a column to re-sort."
                    actions={<Tabs value={filter} onChange={setFilter} items={[
                      { value: 'ALL', label: `All (${rows.length})` },
                      { value: 'NOT_REPORTING', label: `Not reporting (${counts.notReporting})` },
                      { value: 'PARTIAL', label: `Partial (${counts.partial})` },
                      { value: 'FRESH', label: `Fresh (${counts.fresh})` },
                    ]} />} />
                  {sorted.length === 0 ? <EmptyState title={rows.length ? 'No hospitals match this filter' : 'No verified hospitals in your area yet'} /> : (
                    <Table>
                      <thead>
                        <tr>
                          <SortHeader label="Hospital" sortKey="name" sort={sort} onSort={toggle} />
                          <SortHeader label="District" sortKey="district" sort={sort} onSort={toggle} />
                          <SortHeader label="Last report" sortKey="age" sort={sort} onSort={toggle} />
                          <SortHeader label="Fresh" sortKey="fresh" sort={sort} onSort={toggle} align="right" />
                          <SortHeader label="Stale" sortKey="stale" sort={sort} onSort={toggle} align="right" />
                          <SortHeader label="Status" sortKey="state" sort={sort} onSort={toggle} />
                        </tr>
                      </thead>
                      <tbody>
                        {sorted.map((r) => (
                          <tr key={r.hospital_id}>
                            <td><div className="flex flex-wrap items-center gap-1.5 font-medium">{r.name}<DemoBadge show={r.is_synthetic} /></div><div className="text-xs text-[var(--text-faint)]">{r.code}</div></td>
                            <td><DistrictLink id={r.district_id}>{r.district_name}</DistrictLink></td>
                            <td className={`whitespace-nowrap ${r.last_report_minutes_ago === null ? 'text-[var(--critical-ink)]' : ''}`}>{formatAge(r.last_report_minutes_ago)}</td>
                            <td className="text-right tabular-nums">{r.resources_fresh}</td>
                            <td className={`text-right tabular-nums ${r.resources_stale ? 'font-semibold text-[var(--urgent-ink)]' : ''}`}>{r.resources_stale}</td>
                            <td><ReportingChip state={r.state} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </Card>
                <IntegrationSummary counts={integrations} />
              </div>
            </div>
          )}
    </>
  );
}
