import { Badge, EmptyState, Table } from '@/components/ui';
import { pct } from '@/lib/format';
import { SortHeader, useSort } from './sort';
import type { DistrictRow } from './types';
import { DistrictLink, IcuCell } from './ui';

type DKey = 'name' | 'division' | 'verified' | 'notReporting' | 'freshness' | 'icu' | 'shortage';

export function DistrictSummaryTable({ rows }: { rows: DistrictRow[] }) {
  const { sorted, sort, toggle } = useSort<DistrictRow, DKey>(rows, {
    name: (r) => r.name, division: (r) => r.division, verified: (r) => r.hospitals_verified, notReporting: (r) => r.not_reporting,
    freshness: (r) => r.data_freshness_pct, icu: (r) => (r.icu_operational ? r.icu_available : null), shortage: (r) => r.shortage_hospitals,
  }, { key: 'shortage', dir: 'desc' });
  if (rows.length === 0) return <EmptyState title="No districts configured" />;
  return (
    <Table>
      <thead>
        <tr>
          <SortHeader label="District" sortKey="name" sort={sort} onSort={toggle} />
          <SortHeader label="Division" sortKey="division" sort={sort} onSort={toggle} />
          <SortHeader label="Verified hospitals" sortKey="verified" sort={sort} onSort={toggle} align="right" />
          <SortHeader label="Not reporting" sortKey="notReporting" sort={sort} onSort={toggle} align="right" />
          <SortHeader label="Freshness" sortKey="freshness" sort={sort} onSort={toggle} align="right" />
          <SortHeader label="ICU available" sortKey="icu" sort={sort} onSort={toggle} />
          <SortHeader label="Hospitals with shortage" sortKey="shortage" sort={sort} onSort={toggle} align="right" />
        </tr>
      </thead>
      <tbody>
        {sorted.map((d) => (
          <tr key={d.district_id}>
            <td><DistrictLink id={d.district_id}>{d.name}</DistrictLink></td>
            <td className="text-[var(--text-muted)]">{d.division ?? '—'}</td>
            <td className="text-right tabular-nums">{d.hospitals_verified}</td>
            <td className="text-right tabular-nums">{d.not_reporting > 0 ? <Badge tone="warning">{d.not_reporting}</Badge> : d.hospitals_verified ? 0 : '—'}</td>
            <td className="text-right tabular-nums">{d.data_freshness_pct === null ? <span className="text-xs text-[var(--text-faint)]">No data</span> : pct(d.data_freshness_pct)}</td>
            <td><IcuCell d={d} /></td>
            <td className="text-right">{d.shortage_hospitals > 0 ? <Badge tone="danger">{d.shortage_hospitals} hospital{d.shortage_hospitals === 1 ? '' : 's'}</Badge> : <span className="text-xs text-[var(--text-faint)]">{d.hospitals_verified ? 'None' : '—'}</span>}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
