import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from 'recharts';
import { LineChart as LineChartIcon } from 'lucide-react';
import { get, qs } from '@/lib/api';
import { pct } from '@/lib/format';
import { useDocumentTitle, useLiveInvalidation } from '@/lib/hooks';
import { Alert, Card, CardHeader, EmptyState, ErrorState, Field, PageHeader, Select, Spinner, Stat, Table } from '@/components/ui';
import { useHospital } from './context';
import { hk, k, useResources, type HospitalAnalytics, type TrendPoint } from './_parts/api';
import { CriticalTag } from './_parts/ui';

const HOURS = [
  { value: 24, label: 'Last 24 hours' },
  { value: 48, label: 'Last 48 hours' },
  { value: 168, label: 'Last 7 days' },
  { value: 720, label: 'Last 30 days' },
];

// Categorical slots 1 & 2 of the validated reference palette (light / dark), plus a neutral reference line.
const chartVars = '[--s-avail:#257de0] [--s-occ:#f47230] [--s-cap:#94a3b8] [.dark_&]:[--s-avail:#338ced] [.dark_&]:[--s-occ:#e76624] [.dark_&]:[--s-cap:#64748b]';
const SERIES = [
  { key: 'available', label: 'Available', color: 'var(--s-avail)', dash: undefined },
  { key: 'occupied', label: 'Occupied', color: 'var(--s-occ)', dash: undefined },
  { key: 'operational_capacity', label: 'Operational capacity', color: 'var(--s-cap)', dash: '5 4' },
] as const;

const fmtBucket = (iso: string, hours: number) => new Date(iso).toLocaleString('en-IN', hours > 48
  ? { day: 'numeric', month: 'short', hour: '2-digit' } : { hour: '2-digit', minute: '2-digit' });

function TrendTooltip({ active, payload, label, hours }: TooltipProps<number, string> & { hours: number }) {
  if (!active || !payload?.length) return null;
  const stale = (payload[0].payload as TrendPoint).stale_hospitals;
  return (
    <div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2 text-xs shadow-[var(--shadow-md)]">
      <p className="mb-1 font-medium text-[var(--text-main)]">{fmtBucket(String(label), Math.max(hours, 49))}</p>
      {payload.map((p) => (
        <p key={String(p.dataKey)} className="flex items-center gap-2 text-[var(--text-muted)]">
          <span className="inline-block h-0.5 w-3 rounded" style={{ background: p.color }} aria-hidden />
          <span>{p.name}</span><span className="ml-auto pl-3 font-semibold tabular-nums text-[var(--text-main)]">{p.value}</span>
        </p>
      ))}
      {stale > 0 && <p className="mt-1 text-[var(--urgent-ink)]">Figure was out of date at this hour</p>}
    </div>
  );
}

function OccupancyBar({ value }: { value: number | null }) {
  if (value === null) return <span className="text-xs text-[var(--text-faint)]">—</span>;
  const tone = value >= 90 ? 'var(--critical)' : value >= 75 ? 'var(--urgent)' : 'var(--stable)';
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--bg-card-subtle)]" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)} aria-label="Occupancy">
        <div className="h-full rounded-full" style={{ width: `${Math.min(100, value)}%`, background: tone }} />
      </div>
      <span className="text-sm tabular-nums">{pct(value)}</span>
    </div>
  );
}

export default function Analytics() {
  const { hospital } = useHospital();
  useDocumentTitle('Analytics');
  const resources = useResources(hospital.id);
  const a = useQuery({ queryKey: hk.analytics(hospital.id), queryFn: () => get<HospitalAnalytics>(`/hospitals/${hospital.id}/analytics`) });
  useLiveInvalidation(['resource.updated', 'referral.updated'], [k(hk.analytics(hospital.id))]);

  const [code, setCode] = useState('');
  const [hours, setHours] = useState(48);
  const options = resources.data ?? [];
  const selected = code || options.find((r) => r.resource_code === 'ICU_BED')?.resource_code || options[0]?.resource_code || '';
  const trends = useQuery({
    queryKey: hk.trends(hospital.id, selected, hours), enabled: !!selected,
    queryFn: () => get<{ points: TrendPoint[] }>(`/analytics/trends${qs({ hospital_id: hospital.id, resource_code: selected, hours })}`),
  });
  const points = trends.data?.points ?? [];
  const [tableView, setTableView] = useState(false);

  const ref7 = a.data?.referrals_7d ?? {};
  const ev7 = a.data?.update_events_7d ?? {};
  const refTotal = Object.values(ref7).reduce((s, n) => s + (n ?? 0), 0);
  const evTotal = Object.values(ev7).reduce((s, n) => s + (n ?? 0), 0);
  const selectedName = options.find((r) => r.resource_code === selected)?.name ?? selected;
  const sorted = useMemo(() => [...(a.data?.resources ?? [])].sort((x, y) => Number(y.is_critical) - Number(x.is_critical)), [a.data]);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hospital.name} title="Analytics" description="Occupancy, data freshness and patient-request activity for your hospital." />

      {hospital.verification_status !== 'VERIFIED' && (
        <Alert tone="info" title="Limited until verification">Analytics and trends include verified hospitals only. Figures appear here once your hospital is verified.</Alert>
      )}

      {a.isLoading ? <Spinner label="Loading analytics" /> : a.error ? <ErrorState error={a.error} onRetry={() => a.refetch()} /> : a.data && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Data freshness" value={pct(a.data.data_freshness_pct)}
              tone={a.data.data_freshness_pct !== null && a.data.data_freshness_pct < 80 ? 'warning' : undefined}
              hint="Tracked resources within their freshness window" />
            <Stat label="Doctors on duty now" value={a.data.doctors_on_duty} hint="On duty or emergency cover" />
            <Stat label="Patient requests (7 days)" value={refTotal}
              hint={refTotal ? `${ref7.CONFIRMED ?? 0} confirmed · ${ref7.DECLINED ?? 0} declined · ${ref7.EXPIRED ?? 0} expired` : 'No requests this week'} />
            <Stat label="Updates received (7 days)" value={evTotal} tone={ev7.REJECTED ? 'warning' : undefined}
              hint={evTotal ? `${ev7.APPLIED ?? 0} applied · ${ev7.REJECTED ?? 0} rejected · ${(ev7.DUPLICATE ?? 0) + (ev7.OUTDATED ?? 0)} ignored` : 'No updates this week'} />
          </div>

          <Card>
            <CardHeader title="Current occupancy by resource" subtitle="Out-of-date figures are excluded from the totals." />
            {sorted.length === 0 ? <EmptyState title="No current figures">Report bed and equipment counts to see occupancy here.</EmptyState> : (
              <Table>
                <thead>
                  <tr><th scope="col">Resource</th><th scope="col">Operational</th><th scope="col">Occupied</th><th scope="col">Reserved</th><th scope="col">Available</th><th scope="col">Occupancy</th></tr>
                </thead>
                <tbody>
                  {sorted.map((r) => (
                    <tr key={r.resource_code}>
                      <td>
                        <span className="inline-flex flex-wrap items-center gap-1.5 font-medium">{r.name}{r.is_critical && <CriticalTag />}</span>
                        {r.hospitals_stale_or_unknown > 0 && <span className="block text-xs text-[var(--urgent-ink)]">Figure out of date; not counted</span>}
                      </td>
                      <td className="tabular-nums">{r.operational_capacity}</td>
                      <td className="tabular-nums">{r.occupied}</td>
                      <td className="tabular-nums">{r.reserved}</td>
                      <td className="font-semibold tabular-nums">{r.available}</td>
                      <td><OccupancyBar value={r.occupancy_pct} /></td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </>
      )}

      <Card>
        <CardHeader title={<span className="inline-flex items-center gap-2"><LineChartIcon className="size-4" aria-hidden />Trend: {selectedName || 'resource'}</span>}
          subtitle="Hourly snapshots of reported figures."
          actions={
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-48">
                <Field label="Resource" htmlFor="tr-res">
                  <Select id="tr-res" className="h-9" value={selected} onChange={(e) => setCode(e.target.value)} disabled={!options.length}>
                    {options.map((r) => <option key={r.resource_code} value={r.resource_code}>{r.name}</option>)}
                  </Select>
                </Field>
              </div>
              <div className="w-40">
                <Field label="Period" htmlFor="tr-h">
                  <Select id="tr-h" className="h-9" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
                    {HOURS.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}
                  </Select>
                </Field>
              </div>
            </div>
          } />
        <div className="p-5">
          {resources.isLoading || trends.isLoading ? <Spinner label="Loading trend" />
            : !options.length ? <EmptyState title="No resources tracked">Track beds or equipment to see trends.</EmptyState>
              : trends.error ? <ErrorState error={trends.error} onRetry={() => trends.refetch()} />
                : points.length === 0 ? (
                  <EmptyState title="No trend data yet" icon={<LineChartIcon className="size-8" aria-hidden />}>
                    Trends appear after the hourly snapshot job runs. Each hour, Prana AI records the reported figures for verified hospitals; check back after the next snapshot.
                  </EmptyState>
                ) : (
                  <div className="space-y-3">
                    <div className={`h-72 w-full ${chartVars}`} role="img" aria-label={`${selectedName} available, occupied and operational capacity over ${HOURS.find((h) => h.value === hours)?.label.toLowerCase()}`}>
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={points} margin={{ top: 8, right: 16, bottom: 0, left: -8 }}>
                          <CartesianGrid stroke="var(--border)" strokeDasharray="0" vertical={false} />
                          <XAxis dataKey="bucket" tickFormatter={(v: string) => fmtBucket(v, hours)} tick={{ fontSize: 11, fill: 'var(--text-faint)' }}
                            axisLine={{ stroke: 'var(--border)' }} tickLine={false} minTickGap={32} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--text-faint)' }} axisLine={false} tickLine={false} width={44} />
                          <Tooltip content={<TrendTooltip hours={hours} />} cursor={{ stroke: 'var(--border-hover)', strokeWidth: 1 }} />
                          <Legend iconType="plainline" wrapperStyle={{ fontSize: 12, color: 'var(--text-muted)' }} />
                          {SERIES.map((s) => (
                            <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2}
                              strokeDasharray={s.dash} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--bg-card)' }} isAnimationActive={false} />
                          ))}
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                    <button type="button" className="text-xs font-medium text-[var(--primary)] hover:underline" aria-expanded={tableView}
                      onClick={() => setTableView((v) => !v)}>{tableView ? 'Hide' : 'Show'} data table</button>
                    {tableView && (
                      <Table className="max-h-72 overflow-y-auto rounded-[var(--radius-sm)] border border-[var(--border)]">
                        <thead><tr><th scope="col">Hour</th><th scope="col">Operational</th><th scope="col">Occupied</th><th scope="col">Available</th><th scope="col">Out of date</th></tr></thead>
                        <tbody>
                          {points.map((p) => (
                            <tr key={p.bucket}>
                              <td className="whitespace-nowrap">{fmtBucket(p.bucket, 49)}</td>
                              <td className="tabular-nums">{p.operational_capacity}</td>
                              <td className="tabular-nums">{p.occupied}</td>
                              <td className="tabular-nums">{p.available}</td>
                              <td>{p.stale_hospitals > 0 ? 'Yes' : 'No'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </Table>
                    )}
                  </div>
                )}
        </div>
      </Card>
    </div>
  );
}
