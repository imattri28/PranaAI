import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BedDouble, Cpu, Eye, Globe } from 'lucide-react';
import { get, qs } from '@/lib/api';
import type { Referral, ResourceState } from '@/lib/types';
import { Card, CardHeader, EmptyState, ErrorState, Freshness, Spinner, StatusChip } from '@/components/ui';
import { hk } from './api';

const SEGMENTS = [
  { key: 'occupied', label: 'Occupied', color: 'var(--critical)' },
  { key: 'reserved', label: 'Held / reserved', color: 'var(--urgent)' },
  { key: 'out_of_service', label: 'Out of service', color: 'var(--border-hover)' },
  { key: 'available', label: 'Available', color: 'var(--stable)' },
] as const;

/** One stacked bar per resource. Every segment is also written as a number, so colour is never the only cue. */
function CapacityBar({ r }: { r: ResourceState }) {
  const total = Math.max(r.total_capacity, 1);
  const stale = r.status === 'STALE' || r.status === 'UNKNOWN';
  return (
    <li className="space-y-1.5 px-5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-medium">{r.name}<StatusChip status={r.status} available={r.available} /></p>
        <Freshness at={r.reported_at} source={r.source} thresholdMinutes={r.freshness_threshold_minutes} />
      </div>
      <div className={`flex h-3 overflow-hidden rounded-full bg-[var(--bg-card-subtle)] ${stale ? 'opacity-50' : ''}`}
        role="img" aria-label={`${r.name}: ${r.occupied} occupied, ${r.reserved} held, ${r.out_of_service} out of service, ${r.available} available of ${r.total_capacity}`}>
        {SEGMENTS.map((s) => {
          const v = r[s.key];
          return v > 0 ? <span key={s.key} style={{ width: `${(v / total) * 100}%`, background: s.color }} /> : null;
        })}
      </div>
      <p className="text-xs tabular-nums text-[var(--text-muted)]">
        {SEGMENTS.map((s) => `${r[s.key]} ${s.label.toLowerCase()}`).join(' · ')} · {r.total_capacity} total ({r.operational_capacity} operational)
      </p>
    </li>
  );
}

export function CapacityPanel({ resources, isLoading, error, onRetry }: {
  resources: ResourceState[] | undefined; isLoading: boolean; error: unknown; onRetry: () => void;
}) {
  const beds = (resources ?? []).filter((r) => r.category === 'BED');
  const equipment = (resources ?? []).filter((r) => r.category === 'EQUIPMENT');
  const totals = beds.reduce((a, r) => ({ total: a.total + r.total_capacity, occ: a.occ + r.occupied, res: a.res + r.reserved,
    oos: a.oos + r.out_of_service, avail: a.avail + r.available }), { total: 0, occ: 0, res: 0, oos: 0, avail: 0 });
  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <Card className="lg:col-span-3">
        <CardHeader title={<span className="inline-flex items-center gap-2"><BedDouble className="size-4" aria-hidden />Bed capacity by ward</span>}
          subtitle={beds.length ? `${totals.avail} available · ${totals.occ} occupied · ${totals.res} held · ${totals.oos} out of service · ${totals.total} physical beds` : undefined}
          actions={<Link to="/hospital/beds" className="text-sm font-medium text-[var(--primary)] hover:underline">Update beds</Link>} />
        {isLoading ? <Spinner label="Loading beds" /> : error ? <div className="p-5"><ErrorState error={error} onRetry={onRetry} /></div>
          : beds.length === 0 ? <EmptyState title="No bed types tracked yet" icon={<BedDouble className="size-8" aria-hidden />}>Add ICU, emergency and ward beds under Beds.</EmptyState>
            : (
              <>
                <ul className="divide-y divide-[var(--border)]">{beds.map((r) => <CapacityBar key={r.resource_code} r={r} />)}</ul>
                <div className="flex flex-wrap gap-3 border-t border-[var(--border)] px-5 py-2.5 text-xs text-[var(--text-muted)]">
                  {SEGMENTS.map((s) => <span key={s.key} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />{s.label}</span>)}
                  <span>Faded bars are out of date.</span>
                </div>
              </>
            )}
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader title={<span className="inline-flex items-center gap-2"><Cpu className="size-4" aria-hidden />Equipment & diagnostics</span>}
          actions={<Link to="/hospital/equipment" className="text-sm font-medium text-[var(--primary)] hover:underline">Update</Link>} />
        {isLoading ? <Spinner /> : equipment.length === 0 ? <p className="px-5 py-4 text-sm text-[var(--text-muted)]">No equipment tracked yet.</p> : (
          <ul className="divide-y divide-[var(--border)]">
            {equipment.map((r) => (
              <li key={r.resource_code} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5">
                <span className="text-sm font-medium">{r.name}</span>
                <span className="flex items-center gap-2 text-xs tabular-nums text-[var(--text-muted)]">{r.available}/{r.operational_capacity} free<StatusChip status={r.status} available={r.available} /></span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function isToday(iso: string | null) {
  if (!iso) return false;
  const d = new Date(iso); const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
}

/** Today's outcomes and active bed holds, plus a reminder of exactly what the public sees. */
export function RequestsAndPublicPanel({ hospitalId, openCount }: { hospitalId: string; openCount: number | undefined }) {
  const fetchStatus = (status: string) => get<{ items: Referral[]; total: number }>(`/hospitals/${hospitalId}/referrals${qs({ status, limit: 200 })}`);
  const confirmed = useQuery({ queryKey: hk.referrals(hospitalId, 'CONFIRMED'), queryFn: () => fetchStatus('CONFIRMED'), refetchInterval: 60_000 });
  const declined = useQuery({ queryKey: hk.referrals(hospitalId, 'DECLINED'), queryFn: () => fetchStatus('DECLINED'), refetchInterval: 60_000 });
  const today = (q: typeof confirmed) => (q.data?.items ?? []).filter((r) => isToday(r.responded_at)).length;
  const holds = (confirmed.data?.items ?? []).filter((r) => r.bed_hold.active);
  const n = (v: number | undefined, q?: { isLoading: boolean }) => (q?.isLoading || v === undefined ? '…' : v);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title="Patient requests today" actions={<Link to="/hospital/requests" className="text-sm font-medium text-[var(--primary)] hover:underline">Open inbox</Link>} />
        <dl className="grid grid-cols-2 gap-4 p-5 sm:grid-cols-4">
          {[['Waiting', n(openCount)], ['Confirmed', n(today(confirmed), confirmed)], ['Declined', n(today(declined), declined)], ['Beds held now', n(holds.length, confirmed)]].map(([k, v]) => (
            <div key={k as string}><dt className="text-xs font-medium text-[var(--text-faint)]">{k}</dt><dd className="text-2xl font-semibold tabular-nums">{v}</dd></div>
          ))}
        </dl>
        {holds.length > 0 && (
          <ul className="border-t border-[var(--border)] px-5 py-3 text-sm">
            {holds.map((r) => <li key={r.id} className="flex justify-between gap-2 py-0.5"><span className="font-mono">{r.reference}</span><span className="text-[var(--text-muted)]">{r.bed_hold.resource_name} · until {new Date(r.bed_hold.expires_at!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></li>)}
          </ul>
        )}
      </Card>
      <Card>
        <CardHeader title={<span className="inline-flex items-center gap-2"><Globe className="size-4" aria-hidden />What patients see</span>}
          actions={<Link to={`/hospitals/${hospitalId}`} target="_blank" className="inline-flex items-center gap-1 text-sm font-medium text-[var(--primary)] hover:underline"><Eye className="size-4" aria-hidden />View public page</Link>} />
        <div className="space-y-2 p-5 text-sm text-[var(--text-muted)]">
          <p>Published automatically from this portal, once your hospital is verified:</p>
          <ul className="list-disc space-y-0.5 pl-5">
            <li>Name, location, contact and emergency numbers, 24×7 status</li>
            <li>Services and departments, with their status</li>
            <li>Bed and equipment availability — always with “updated … ago” and the source; out-of-date figures are labelled</li>
            <li>Doctor roster: name, specialty, designation, qualification and whether on duty now (scheduled or confirmed)</li>
          </ul>
          <p>Never published: doctors’ contact details, patient requests, symptoms or identities, internal notes, staff accounts and integration details.</p>
          <p>Hospital admins can hide bed numbers (status only), equipment, doctor names and email/website under <Link to="/hospital/publishing" className="font-medium text-[var(--primary)] hover:underline">Public listing</Link>.</p>
        </div>
      </Card>
    </div>
  );
}
