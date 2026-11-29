import { useMemo, useState } from 'react';
import { AlertOctagon, HelpCircle, RefreshCw, TrendingDown } from 'lucide-react';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, PageHeader, Select, Table } from '@/components/ui';
import { useDocumentTitle } from '@/lib/hooks';
import { dateTime, timeAgo } from '@/lib/format';
import { useAnalyticsLive, useShortages } from './_parts/data';
import { DataProvenance, LiveDot, PageSkeleton } from './_parts/ui';

export default function Shortages() {
  useDocumentTitle('Shortages');
  const q = useShortages();
  useAnalyticsLive();
  const [district, setDistrict] = useState('');
  const [resource, setResource] = useState('');

  const options = useMemo(() => {
    const all = [...(q.data?.shortages ?? []), ...(q.data?.no_data ?? [])];
    return {
      districts: [...new Set(all.map((r) => r.district))].sort(),
      resources: [...new Map(all.map((r) => [r.resource_code, r.resource])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
    };
  }, [q.data]);
  const match = (r: { district: string; resource_code: string }) => (!district || r.district === district) && (!resource || r.resource_code === resource);
  const shortages = (q.data?.shortages ?? []).filter(match);
  const noData = (q.data?.no_data ?? []).filter(match);
  const threshold = q.data ? Math.round(q.data.threshold_ratio * 100) : 10;
  const critical = shortages.filter((s) => s.severity === 'CRITICAL').length;

  return (
    <>
      <PageHeader eyebrow="Command centre" title="Shortages"
        description={`A critical resource is flagged when a fresh report shows available ≤ ${threshold}% of operational capacity (threshold ratio ${q.data?.threshold_ratio ?? 0.1}). Reports that are stale or missing are never counted as shortages or as zero — they are listed separately.`}
        actions={<>
          <span className="self-center"><LiveDot /></span>
          <Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => q.refetch()} loading={q.isFetching && !q.isLoading}>Refresh</Button>
        </>} />
      {q.isLoading ? <PageSkeleton />
        : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
          : q.data && (
            <div className="space-y-6">
              <DataProvenance generatedAt={q.data.generated_at} />
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-56"><Field label="District" htmlFor="sh-district">
                  <Select id="sh-district" value={district} onChange={(e) => setDistrict(e.target.value)}>
                    <option value="">All districts</option>
                    {options.districts.map((d) => <option key={d} value={d}>{d}</option>)}
                  </Select></Field></div>
                <div className="w-64"><Field label="Resource" htmlFor="sh-resource">
                  <Select id="sh-resource" value={resource} onChange={(e) => setResource(e.target.value)}>
                    <option value="">All critical resources</option>
                    {options.resources.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
                  </Select></Field></div>
                {(district || resource) && <Button variant="ghost" onClick={() => { setDistrict(''); setResource(''); }}>Clear filters</Button>}
              </div>

              <Card>
                <CardHeader
                  title={<span className="inline-flex items-center gap-2"><AlertOctagon className="size-4 text-[var(--critical)]" aria-hidden />Critical shortages</span>}
                  subtitle={`${shortages.length} resource${shortages.length === 1 ? '' : 's'} at or below ${threshold}% available · ${critical} with none available`} />
                <div className="border-b border-[var(--border)] px-5 py-2.5 text-xs text-[var(--text-muted)]">
                  <Badge tone="danger">Critical</Badge> none available · <Badge tone="warning">Low</Badge> some available, at or below {threshold}% of operational capacity
                </div>
                {shortages.length === 0 ? (
                  <EmptyState title="No shortages in fresh reports" icon={<TrendingDown className="size-8" aria-hidden />}>
                    No fresh report shows a critical resource at or below the threshold{district || resource ? ' for these filters' : ''}. Check “No current data” below — missing reports can hide a shortage.
                  </EmptyState>
                ) : (
                  <Table>
                    <thead><tr><th scope="col">Severity</th><th scope="col">Resource</th><th scope="col">Hospital</th><th scope="col">District</th><th scope="col" className="text-right">Available</th><th scope="col" className="text-right">Operational</th><th scope="col" className="text-right">Available %</th></tr></thead>
                    <tbody>
                      {shortages.map((r) => (
                        <tr key={`${r.hospital_id}-${r.resource_code}`}>
                          <td><Badge tone={r.severity === 'CRITICAL' ? 'danger' : 'warning'} icon={<AlertOctagon className="size-3.5" aria-hidden />}>{r.severity === 'CRITICAL' ? 'Critical — none available' : 'Low'}</Badge></td>
                          <td className="font-medium">{r.resource}</td>
                          <td>{r.hospital}</td>
                          <td className="text-[var(--text-muted)]">{r.district}</td>
                          <td className={`text-right font-semibold tabular-nums ${r.available === 0 ? 'text-[var(--critical-ink)]' : ''}`}>{r.available}</td>
                          <td className="text-right tabular-nums">{r.operational_capacity}</td>
                          <td className="text-right tabular-nums">{r.operational_capacity ? `${Math.round((100 * r.available) / r.operational_capacity)}%` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </Card>

              <Card>
                <CardHeader
                  title={<span className="inline-flex items-center gap-2"><HelpCircle className="size-4 text-[var(--text-faint)]" aria-hidden />No current data</span>}
                  subtitle={`${noData.length} critical resource report${noData.length === 1 ? '' : 's'} out of date or never received — availability is unknown, not zero`} />
                {noData.length === 0 ? (
                  <EmptyState title="All critical resources have fresh reports">{district || resource ? 'For the selected filters.' : undefined}</EmptyState>
                ) : (
                  <Table>
                    <thead><tr><th scope="col">Status</th><th scope="col">Resource</th><th scope="col">Hospital</th><th scope="col">District</th><th scope="col">Last report</th></tr></thead>
                    <tbody>
                      {noData.map((r) => (
                        <tr key={`${r.hospital_id}-${r.resource_code}`}>
                          <td><Badge tone={r.status === 'STALE' ? 'warning' : 'neutral'}>{r.status === 'STALE' ? 'Out of date' : 'Never reported'}</Badge></td>
                          <td className="font-medium">{r.resource}</td>
                          <td>{r.hospital}</td>
                          <td className="text-[var(--text-muted)]">{r.district}</td>
                          <td className="whitespace-nowrap text-sm">{r.last_report ? <span title={dateTime(r.last_report)}>{timeAgo(r.last_report)} <span className="text-xs text-[var(--text-faint)]">· {dateTime(r.last_report)}</span></span> : <span className="text-[var(--text-faint)]">Never</span>}</td>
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
