import { useMemo, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Alert, Button, Card, CardHeader, EmptyState, ErrorState, PageHeader } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { useDocumentTitle } from '@/lib/hooks';
import { downloadStateCsv, useAnalyticsLive, useCommandScope, useStateOverview } from './_parts/data';
import { DistrictSummaryTable } from './_parts/districtTable';
import type { DistrictRow } from './_parts/types';
import { DataProvenance, DistrictLink, LiveDot, PageSkeleton } from './_parts/ui';

const AXIS = { fontSize: 11, fill: 'var(--text-faint)' };
const OPERATIONAL = '#94a3b8';

export default function Districts() {
  useDocumentTitle('District comparison');
  const scope = useCommandScope();
  const q = useStateOverview(scope.stateLevel);
  useAnalyticsLive();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const exportCsv = async () => {
    setExporting(true);
    setExportError(null);
    try { await downloadStateCsv(); } catch (e) { setExportError(e instanceof ApiError ? e.message : 'The report could not be downloaded.'); } finally { setExporting(false); }
  };

  if (!scope.stateLevel) {
    return (
      <>
        <PageHeader eyebrow="Command centre" title="District comparison" />
        <Alert tone="info" title="Comparison across districts needs statewide access">
          Your account covers {scope.districtIds.length === 1 ? 'one district' : `${scope.districtIds.length} districts`}.{' '}
          {scope.districtIds.map((id, i) => <span key={id}>{i > 0 && ', '}<DistrictLink id={id}>Open district {scope.districtIds.length > 1 ? i + 1 : 'detail'}</DistrictLink></span>)}
        </Alert>
      </>
    );
  }

  return (
    <>
      <PageHeader eyebrow="Command centre · Jammu & Kashmir" title="District comparison"
        description="Compare verified hospital coverage, ICU capacity and reporting freshness across districts."
        actions={<>
          <span className="self-center"><LiveDot /></span>
          <Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => q.refetch()} loading={q.isFetching && !q.isLoading}>Refresh</Button>
          <Button icon={<Download className="size-4" aria-hidden />} onClick={exportCsv} loading={exporting} disabled={!q.data}>Export CSV</Button>
        </>} />
      {exportError && <div className="mb-4"><Alert tone="danger" title="Export failed">{exportError}</Alert></div>}
      {q.isLoading ? <PageSkeleton />
        : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
          : q.data && (
            <div className="space-y-6">
              <DataProvenance generatedAt={q.data.generated_at} />
              <div className="grid gap-6 xl:grid-cols-2">
                <IcuChart rows={q.data.districts} />
                <FreshnessChart rows={q.data.districts} />
              </div>
              <Card>
                <CardHeader title="Comparison table" subtitle="Sort any column. Districts without verified hospitals show “—” rather than zero." />
                <DistrictSummaryTable rows={q.data.districts} />
              </Card>
            </div>
          )}
    </>
  );
}

function ExcludedNote({ label, rows }: { label: string; rows: DistrictRow[] }) {
  if (rows.length === 0) return null;
  return <p className="mt-3 text-xs text-[var(--text-muted)]"><span className="font-medium">{label}:</span> {rows.map((r) => r.name).join(', ')}</p>;
}

function IcuChart({ rows }: { rows: DistrictRow[] }) {
  const { data, noFresh, noHospitals } = useMemo(() => ({
    data: rows.filter((r) => r.hospitals_verified > 0 && r.icu_operational).map((r) => ({ name: r.name, available: r.icu_available ?? 0, operational: r.icu_operational ?? 0 })),
    noFresh: rows.filter((r) => r.hospitals_verified > 0 && !r.icu_operational),
    noHospitals: rows.filter((r) => r.hospitals_verified === 0),
  }), [rows]);
  return (
    <Card>
      <CardHeader title="ICU beds: available vs operational" subtitle="Fresh hospital reports only" />
      <div className="p-5">
        {data.length === 0 ? <EmptyState title="No fresh ICU reports">No district currently has a fresh ICU capacity report.</EmptyState> : (
          <div className="h-72" role="img" aria-label="Bar chart comparing ICU beds available and operational by district. The table below lists the same figures.">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }} barGap={2}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={AXIS} stroke="var(--border)" interval={0} angle={data.length > 6 ? -30 : 0} textAnchor={data.length > 6 ? 'end' : 'middle'} height={data.length > 6 ? 56 : 30} />
                <YAxis allowDecimals={false} tick={AXIS} stroke="var(--border)" />
                <Tooltip cursor={{ fill: 'var(--bg-card-subtle)' }} contentStyle={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12, color: 'var(--text-main)' }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="operational" name="Operational" fill={OPERATIONAL} radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Bar dataKey="available" name="Available" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        <ExcludedNote label="No fresh ICU capacity reported" rows={noFresh} />
        <ExcludedNote label="No verified hospitals" rows={noHospitals} />
      </div>
    </Card>
  );
}

function FreshnessChart({ rows }: { rows: DistrictRow[] }) {
  const { data, none } = useMemo(() => ({
    data: rows.filter((r) => r.data_freshness_pct !== null).map((r) => ({ name: r.name, freshness: r.data_freshness_pct ?? 0 })),
    none: rows.filter((r) => r.data_freshness_pct === null),
  }), [rows]);
  return (
    <Card>
      <CardHeader title="Data freshness by district" subtitle="Share of tracked resources reported within their freshness window" />
      <div className="p-5">
        {data.length === 0 ? <EmptyState title="No tracked resources yet" /> : (
          <div className="h-72" role="img" aria-label="Bar chart of data freshness percentage by district. The table below lists the same figures.">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={AXIS} stroke="var(--border)" interval={0} angle={data.length > 6 ? -30 : 0} textAnchor={data.length > 6 ? 'end' : 'middle'} height={data.length > 6 ? 56 : 30} />
                <YAxis domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} tick={AXIS} stroke="var(--border)" />
                <Tooltip formatter={(v: number) => [`${v}%`, 'Freshness']} cursor={{ fill: 'var(--bg-card-subtle)' }}
                  contentStyle={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12, color: 'var(--text-main)' }} />
                <Bar dataKey="freshness" name="Freshness" fill="var(--info)" radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        <ExcludedNote label="No tracked resources" rows={none} />
      </div>
    </Card>
  );
}
