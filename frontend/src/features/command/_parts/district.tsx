import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, BedDouble, Building2, Gauge, Stethoscope, TrendingUp, Wind } from 'lucide-react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardHeader, DemoBadge, EmptyState, ErrorState, Select, Spinner, Table } from '@/components/ui';
import { useCatalogue } from '@/lib/hooks';
import { dateTime, humanize, pct } from '@/lib/format';
import { useTrends } from './data';
import { SortHeader, useSort } from './sort';
import type { DistrictOverview, HospitalDetailRow, TrendPoint } from './types';
import {
  AvailabilityFigure, formatAge, Kpi, nf, noFreshData, ReferralBreakdown, referralTotal, ReportingChip, reportingState,
  ShortageCodes, VerificationBadge,
} from './ui';

export function useResourceNames() {
  const cat = useCatalogue();
  return useMemo(() => new Map((cat.data?.resource_types ?? []).map((r) => [r.code, r.name])), [cat.data]);
}

// ---------------------------------------------------------------- KPIs
export function DistrictKpis({ data }: { data: DistrictOverview }) {
  const find = (c: string) => data.resources.find((r) => r.resource_code === c);
  const icu = find('ICU_BED');
  const er = find('EMERGENCY_BED');
  const vent = find('VENTILATOR');
  const h = data.hospitals;
  const refs = referralTotal(data.referrals_24h);
  const shortageHospitals = data.hospitals_detail.filter((x) => x.verification_status === 'VERIFIED' && x.resources_fresh > 0 && x.shortages.length > 0).length;
  const resHint = (r: typeof icu) => (r ? `${r.hospitals_reporting} hospital${r.hospitals_reporting === 1 ? '' : 's'} fresh${r.hospitals_stale_or_unknown ? ` · ${r.hospitals_stale_or_unknown} stale / no data` : ''}` : 'Not tracked by any verified hospital');
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi label="Verified hospitals" icon={<Building2 className="size-4" />} value={`${h.verified} / ${h.total}`}
        hint={h.total - h.verified > 0 ? `${h.total - h.verified} awaiting or outside verification` : 'All active hospitals verified'} />
      <Kpi label="ICU beds available" icon={<BedDouble className="size-4" />} value={<AvailabilityFigure resource={icu} size="lg" />} hint={resHint(icu)}
        tone={!noFreshData(icu) && icu!.available === 0 ? 'danger' : undefined} />
      <Kpi label="Emergency beds available" icon={<Activity className="size-4" />} value={<AvailabilityFigure resource={er} size="lg" />} hint={resHint(er)} />
      <Kpi label="Ventilators available" icon={<Wind className="size-4" />} value={<AvailabilityFigure resource={vent} size="lg" />} hint={resHint(vent)} />
      <Kpi label="Data freshness" icon={<Gauge className="size-4" />} value={data.data_freshness_pct === null ? <span className="text-lg text-[var(--text-faint)]">No tracked resources</span> : pct(data.data_freshness_pct)}
        hint="Share of tracked resources with a report inside their freshness window"
        tone={data.data_freshness_pct !== null && data.data_freshness_pct < 80 ? 'warning' : undefined} />
      <Kpi label="Doctors on duty now" icon={<Stethoscope className="size-4" />} value={nf(data.doctors_on_duty)} hint="From confirmed duty rosters at verified hospitals" />
      <Kpi label="Hospitals not reporting" value={nf(h.not_reporting)} tone={h.not_reporting > 0 ? 'warning' : undefined}
        hint={`${h.reporting_partially_stale} partially stale · ${h.reporting_fresh} fully fresh`} />
      <Kpi label="Referrals (24 h)" value={nf(refs)} hint={<ReferralBreakdown counts={data.referrals_24h} />} />
      {shortageHospitals > 0 && (
        <div className="sm:col-span-2 xl:col-span-4">
          <p className="text-sm text-[var(--critical-ink)]">{shortageHospitals} hospital{shortageHospitals === 1 ? '' : 's'} with a critical-resource shortage in fresh reports.</p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- hospitals detail
type HKey = 'name' | 'type' | 'verification' | 'fresh' | 'stale' | 'age' | 'shortages';

export function HospitalsDetailTable({ rows }: { rows: HospitalDetailRow[] }) {
  const names = useResourceNames();
  const { sorted, sort, toggle } = useSort<HospitalDetailRow, HKey>(rows, {
    name: (r) => r.name, type: (r) => r.hospital_type, verification: (r) => r.verification_status,
    fresh: (r) => r.resources_fresh, stale: (r) => r.resources_stale,
    // Never-reported hospitals sort as "oldest" when ordering by age.
    age: (r) => (r.verification_status !== 'VERIFIED' ? null : r.last_report_minutes_ago ?? Number.MAX_SAFE_INTEGER),
    shortages: (r) => r.shortages.length,
  }, { key: 'name', dir: 'asc' });
  if (rows.length === 0) return <EmptyState title="No hospitals registered in this district">Hospitals appear here once they register and are onboarded.</EmptyState>;
  return (
    <Table>
      <thead>
        <tr>
          <SortHeader label="Hospital" sortKey="name" sort={sort} onSort={toggle} />
          <SortHeader label="Type" sortKey="type" sort={sort} onSort={toggle} />
          <SortHeader label="Verification" sortKey="verification" sort={sort} onSort={toggle} />
          <th scope="col">Reporting</th>
          <SortHeader label="Fresh" sortKey="fresh" sort={sort} onSort={toggle} align="right" />
          <SortHeader label="Stale" sortKey="stale" sort={sort} onSort={toggle} align="right" />
          <SortHeader label="Last report" sortKey="age" sort={sort} onSort={toggle} />
          <SortHeader label="Shortages" sortKey="shortages" sort={sort} onSort={toggle} />
        </tr>
      </thead>
      <tbody>
        {sorted.map((h) => {
          const verified = h.verification_status === 'VERIFIED';
          return (
            <tr key={h.hospital_id}>
              <td>
                <div className="flex flex-wrap items-center gap-1.5 font-medium text-[var(--text-main)]">{h.name}<DemoBadge show={h.is_synthetic} /></div>
                <div className="text-xs text-[var(--text-faint)]">{h.code}</div>
              </td>
              <td className="text-xs text-[var(--text-muted)]">{humanize(h.hospital_type)}</td>
              <td><VerificationBadge status={h.verification_status} /></td>
              <td><ReportingChip state={reportingState(h)} /></td>
              <td className="text-right tabular-nums">{verified ? h.resources_fresh : '—'}</td>
              <td className={`text-right tabular-nums ${h.resources_stale > 0 ? 'text-[var(--urgent-ink)]' : ''}`}>{verified ? h.resources_stale : '—'}</td>
              <td className="whitespace-nowrap text-xs">{verified ? formatAge(h.last_report_minutes_ago) : 'Not tracked'}</td>
              <td>{verified ? <ShortageCodes codes={h.shortages} names={names} /> : <span className="text-xs text-[var(--text-faint)]">—</span>}</td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}

// ---------------------------------------------------------------- trends
const HOUR_OPTIONS = [{ v: 24, l: 'Last 24 hours' }, { v: 48, l: 'Last 48 hours' }, { v: 168, l: 'Last 7 days' }, { v: 720, l: 'Last 30 days' }];
const SERIES = {
  available: { label: 'Available', color: 'var(--primary)' },
  occupied: { label: 'Occupied', color: '#6366f1' },
  operational_capacity: { label: 'Operational capacity', color: 'var(--text-faint)' },
} as const;

function TrendTooltip({ active, payload }: { active?: boolean; payload?: { payload: TrendPoint }[] }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2 text-xs shadow-[var(--shadow-md)]">
      <p className="mb-1 font-semibold text-[var(--text-main)]">{dateTime(p.bucket)}</p>
      {(Object.keys(SERIES) as (keyof typeof SERIES)[]).map((k) => (
        <p key={k} className="flex items-center gap-2 text-[var(--text-muted)]">
          <span className="size-2 rounded-full" style={{ background: SERIES[k].color }} aria-hidden />
          {SERIES[k].label}: <span className="font-medium tabular-nums text-[var(--text-main)]">{p[k]}</span>
        </p>
      ))}
      {p.stale_hospitals > 0 && <p className="mt-1 text-[var(--urgent-ink)]">{p.stale_hospitals} hospital report{p.stale_hospitals === 1 ? '' : 's'} stale in this hour</p>}
    </div>
  );
}

export function TrendsCard({ districtId }: { districtId: string }) {
  const cat = useCatalogue();
  const [resource, setResource] = useState('ICU_BED');
  const [hours, setHours] = useState(48);
  const q = useTrends(districtId, resource, hours);
  const points = q.data?.points ?? [];
  const fmtTick = (iso: string) => {
    const d = new Date(iso);
    return hours > 48 ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  };
  return (
    <Card>
      <CardHeader title="Capacity trend" subtitle="Hourly snapshots of hospital-reported figures for verified hospitals"
        actions={
          <div className="flex flex-wrap gap-2">
            <div className="w-52"><label className="sr-only" htmlFor="trend-resource">Resource</label>
              <Select id="trend-resource" value={resource} onChange={(e) => setResource(e.target.value)}>
                {(cat.data?.resource_types ?? [{ code: 'ICU_BED', name: 'ICU bed' }]).map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
              </Select>
            </div>
            <div className="w-40"><label className="sr-only" htmlFor="trend-hours">Period</label>
              <Select id="trend-hours" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
                {HOUR_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
              </Select>
            </div>
          </div>
        } />
      <div className="p-5">
        {q.isLoading ? <div className="grid h-64 place-items-center"><Spinner label="Loading trend" /></div>
          : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
            : points.length === 0 ? (
              <EmptyState title="No trend data yet" icon={<TrendingUp className="size-8" aria-hidden />}>
                Trends appear after the hourly snapshot job runs. Each point is a roll-up of the reports received in that hour.
              </EmptyState>
            ) : (
              <>
                <div className="h-72" role="img" aria-label={`Line chart of ${resource} availability over ${hours} hours`}>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: -8 }}>
                      <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="bucket" tickFormatter={fmtTick} tick={{ fontSize: 11, fill: 'var(--text-faint)' }} stroke="var(--border)" minTickGap={24} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--text-faint)' }} stroke="var(--border)" />
                      <Tooltip content={<TrendTooltip />} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Line type="monotone" dataKey="operational_capacity" name={SERIES.operational_capacity.label} stroke={SERIES.operational_capacity.color} strokeWidth={2} strokeDasharray="5 4" dot={false} />
                      <Line type="monotone" dataKey="occupied" name={SERIES.occupied.label} stroke={SERIES.occupied.color} strokeWidth={2} dot={false} />
                      <Line type="monotone" dataKey="available" name={SERIES.available.label} stroke={SERIES.available.color} strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer text-[var(--text-muted)]">Show data table</summary>
                  <Table className="mt-2 max-h-72 overflow-y-auto">
                    <thead><tr><th scope="col">Hour</th><th className="text-right">Available</th><th className="text-right">Occupied</th><th className="text-right">Operational</th><th className="text-right">Stale reports</th></tr></thead>
                    <tbody>
                      {points.map((p) => (
                        <tr key={p.bucket}><td>{dateTime(p.bucket)}</td><td className="text-right tabular-nums">{p.available}</td><td className="text-right tabular-nums">{p.occupied}</td>
                          <td className="text-right tabular-nums">{p.operational_capacity}</td><td className="text-right tabular-nums">{p.stale_hospitals}</td></tr>
                      ))}
                    </tbody>
                  </Table>
                </details>
              </>
            )}
      </div>
    </Card>
  );
}

export function FullDetailLink({ id }: { id: string }) {
  return <Link to={`/command/districts/${id}`} className="inline-flex h-10 items-center rounded-[var(--radius-sm)] bg-[var(--primary)] px-4 text-sm font-medium text-white hover:bg-[var(--primary-dark)]">Open district detail</Link>;
}
