import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, BedDouble, CalendarClock, CheckCircle2, Clock, Inbox, PlugZap } from 'lucide-react';
import { get, qs } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { useDocumentTitle, useLiveInvalidation } from '@/lib/hooks';
import {
  Alert, Badge, Card, CardHeader, DemoBadge, EmptyState, ErrorState, PageHeader, Spinner, Stat, StatusChip, sourceLabel,
} from '@/components/ui';
import { useHospital } from './context';
import {
  hk, k, useDoctors, useNames, useOpenReferrals, useResources, type IntegrationClient, type ResourceEvent,
} from './_parts/api';
import { EventStatusBadge, HealthBadge, UrgencyBadge, VerificationBadge, countdown, isForbidden, useNow } from './_parts/ui';
import { CapacityPanel, RequestsAndPublicPanel } from './_parts/CapacityPanel';

const linkCls = 'inline-flex items-center gap-1 text-sm font-medium text-[var(--primary)] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--primary)] rounded';

export default function Overview() {
  const { hospital, isAdmin } = useHospital();
  useDocumentTitle('Hospital overview');
  const names = useNames();
  const now = useNow(60_000);
  const resources = useResources(hospital.id);
  const referrals = useOpenReferrals(hospital.id);
  const doctors = useDoctors(hospital.id);
  const events = useQuery({
    queryKey: hk.events(hospital.id, { recent: 8 }),
    queryFn: () => get<{ items: ResourceEvent[]; total: number }>(`/hospitals/${hospital.id}/resource-events${qs({ limit: 8 })}`),
  });
  const integrations = useQuery({
    queryKey: hk.integrations(hospital.id), enabled: isAdmin,
    queryFn: async () => (await get<{ items: IntegrationClient[] }>(`/hospitals/${hospital.id}/integrations`)).items,
  });
  useLiveInvalidation(['resource.updated', 'referral.updated', 'schedule.updated'], [
    k(hk.resources(hospital.id)), k(hk.referrals(hospital.id)), k(hk.doctors(hospital.id)), k(hk.events(hospital.id)),
  ]);

  const kpi = useMemo(() => {
    const items = resources.data ?? [];
    const isStale = (s: string) => s === 'STALE' || s === 'UNKNOWN';
    const beds = items.filter((r) => r.category === 'BED');
    const bedsAvail = beds.filter((r) => !isStale(r.status)).reduce((a, r) => a + r.available, 0);
    const critical = items.filter((r) => names.resourceType(r.resource_code)?.is_critical);
    const criticalLow = critical.filter((r) => !isStale(r.status) && r.operational_capacity > 0 && r.available / r.operational_capacity <= 0.1);
    const stale = items.filter((r) => isStale(r.status));
    return { beds, bedsAvail, critical, criticalLow, stale };
  }, [resources.data, names]);

  const docs = doctors.data ?? [];
  const onDuty = docs.filter((d) => d.availability.status === 'ON_DUTY' || d.availability.status === 'EMERGENCY_COVER');
  const onDutyConfirmed = onDuty.filter((d) => d.availability.confirmed).length;
  const unconfirmedNow = docs.filter((d) => ['ON_DUTY', 'EMERGENCY_COVER', 'ON_CALL'].includes(d.availability.status) && !d.availability.confirmed);
  const open = referrals.data?.items ?? [];
  const pending = open.filter((r) => r.status === 'SUBMITTED');
  const emergencies = open.filter((r) => r.urgency === 'EMERGENCY').length;

  const attentionCount = kpi.stale.length + pending.length + unconfirmedNow.length;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Hospital portal" title={hospital.name}
        description={<span className="inline-flex flex-wrap items-center gap-2">
          <span>{hospital.district.name} district · {hospital.code}</span>
          <VerificationBadge status={hospital.verification_status} />
          <DemoBadge show={hospital.is_synthetic} />
        </span>} />

      {hospital.verification_status !== 'VERIFIED' && (
        <Alert tone="warning" title="Not yet visible to patients">
          This hospital is {hospital.verification_status.replace('_', ' ').toLowerCase()}. You can prepare inventory, services and rosters now;
          they are shown publicly once the Prana AI onboarding team verifies the facility.
        </Alert>
      )}

      {/* KPI tiles */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Beds reported available"
          value={resources.isLoading ? '…' : kpi.bedsAvail}
          hint={kpi.beds.length ? `${kpi.beds.length} bed types · current figures only` : 'No bed types tracked'} />
        <Stat label="Critical resources low"
          value={resources.isLoading ? '…' : `${kpi.criticalLow.length} / ${kpi.critical.length}`}
          tone={kpi.criticalLow.length ? 'danger' : undefined}
          hint={kpi.criticalLow.length ? kpi.criticalLow.map((r) => r.name).join(', ') : 'Critical types at or below 10% available'} />
        <Stat label="Out-of-date figures" value={resources.isLoading ? '…' : kpi.stale.length}
          tone={kpi.stale.length ? 'warning' : undefined}
          hint={kpi.stale.length ? 'Shown to patients as out of date' : 'All figures within their freshness window'} />
        <Stat label="Open patient requests" value={referrals.isLoading ? '…' : referrals.error ? '—' : open.length}
          tone={emergencies ? 'danger' : pending.length ? 'warning' : undefined}
          hint={emergencies ? `${emergencies} emergency` : `${pending.length} not yet acknowledged`} />
        <Stat label="Doctors on duty now" value={doctors.isLoading ? '…' : onDuty.length}
          hint={onDuty.length ? `${onDutyConfirmed} confirmed · ${onDuty.length - onDutyConfirmed} scheduled only` : 'From the duty roster'} />
      </div>

      <CapacityPanel resources={resources.data} isLoading={resources.isLoading} error={resources.error} onRetry={() => resources.refetch()} />
      <RequestsAndPublicPanel hospitalId={hospital.id} openCount={referrals.data?.items.length} />

      <div className="grid gap-6 lg:grid-cols-5">
        {/* Needs attention */}
        <Card className="lg:col-span-3">
          <CardHeader title="Needs attention" subtitle="Out-of-date figures, unacknowledged requests and unconfirmed duty"
            actions={attentionCount ? <Badge tone="warning">{attentionCount} item{attentionCount === 1 ? '' : 's'}</Badge> : undefined} />
          {resources.isLoading || referrals.isLoading || doctors.isLoading ? <Spinner label="Checking" />
            : resources.error ? <div className="p-5"><ErrorState error={resources.error} onRetry={() => resources.refetch()} /></div>
              : attentionCount === 0 ? (
                <EmptyState title="Nothing needs attention" icon={<CheckCircle2 className="size-8 text-[var(--stable)]" aria-hidden />}>
                  Every figure is fresh, every request has been seen and current duty is confirmed.
                </EmptyState>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {pending.map((r) => {
                    const c = countdown(r.expires_at, now);
                    return (
                      <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <Inbox className="mt-0.5 size-4 shrink-0 text-[var(--text-faint)]" aria-hidden />
                          <div className="min-w-0">
                            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                              Request {r.reference} <UrgencyBadge urgency={r.urgency} />
                            </p>
                            <p className="text-xs text-[var(--text-muted)]">
                              {r.specialty_code ? names.specialty(r.specialty_code) : 'General'} · received {timeAgo(r.created_at)} ·{' '}
                              <span className={c.soon ? 'font-medium text-[var(--critical-ink)]' : ''}>{c.text}</span>
                            </p>
                          </div>
                        </div>
                        <Link to="/hospital/requests" className={linkCls}>Respond <ArrowRight className="size-3.5" aria-hidden /></Link>
                      </li>
                    );
                  })}
                  {kpi.stale.map((r) => (
                    <li key={r.resource_code} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                      <div className="flex min-w-0 items-start gap-3">
                        <Clock className="mt-0.5 size-4 shrink-0 text-[var(--urgent)]" aria-hidden />
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">{r.name} <StatusChip status={r.status} /></p>
                          <p className="text-xs text-[var(--text-muted)]">
                            {r.reported_at ? `Last updated ${timeAgo(r.reported_at)}` : 'Never reported'} · stale after {r.freshness_threshold_minutes} min
                          </p>
                        </div>
                      </div>
                      <Link to={r.category === 'EQUIPMENT' ? '/hospital/equipment' : '/hospital/beds'} className={linkCls}>
                        Update now <ArrowRight className="size-3.5" aria-hidden />
                      </Link>
                    </li>
                  ))}
                  {unconfirmedNow.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                      <div className="flex min-w-0 items-start gap-3">
                        <CalendarClock className="mt-0.5 size-4 shrink-0 text-[var(--info)]" aria-hidden />
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{d.full_name}: {d.availability.status.replace('_', ' ').toLowerCase()} (scheduled, not confirmed)</p>
                          <p className="text-xs text-[var(--text-muted)]">Confirm the doctor is actually present so patients see “confirmed”.</p>
                        </div>
                      </div>
                      <Link to="/hospital/schedules" className={linkCls}>Confirm <ArrowRight className="size-3.5" aria-hidden /></Link>
                    </li>
                  ))}
                </ul>
              )}
          {referrals.error && !isForbidden(referrals.error) && <div className="px-5 pb-4"><ErrorState error={referrals.error} onRetry={() => referrals.refetch()} /></div>}
        </Card>

        <div className="space-y-6 lg:col-span-2">
          {/* Integration health (admin) */}
          {isAdmin && (
            <Card>
              <CardHeader title={<span className="inline-flex items-center gap-2"><PlugZap className="size-4" aria-hidden />Integration health</span>}
                actions={<Link to="/hospital/integrations" className={linkCls}>Manage</Link>} />
              {integrations.isLoading ? <Spinner /> : integrations.error ? <div className="p-5"><ErrorState error={integrations.error} onRetry={() => integrations.refetch()} /></div>
                : (integrations.data ?? []).filter((c) => c.health !== 'REVOKED').length === 0 ? (
                  <p className="px-5 py-4 text-sm text-[var(--text-muted)]">
                    No active API keys. Figures are updated through this portal or by CSV upload. Connect your HMIS from Integrations.
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--border)]">
                    {(integrations.data ?? []).filter((c) => c.health !== 'REVOKED').map((c) => (
                      <li key={c.id} className="flex items-center justify-between gap-3 px-5 py-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{c.name}</p>
                          <p className="text-xs text-[var(--text-muted)]">
                            {c.last_success_at ? `Last success ${timeAgo(c.last_success_at)}` : 'No successful update yet'}
                            {c.events_24h.REJECTED ? ` · ${c.events_24h.REJECTED} rejected (24h)` : ''}
                          </p>
                        </div>
                        <HealthBadge health={c.health} />
                      </li>
                    ))}
                  </ul>
                )}
            </Card>
          )}

          {/* Recent updates */}
          <Card>
            <CardHeader title="Recent updates" actions={<Link to="/hospital/history" className={linkCls}>Full history</Link>} />
            {events.isLoading ? <Spinner /> : events.error ? <div className="p-5"><ErrorState error={events.error} onRetry={() => events.refetch()} /></div>
              : !events.data?.items.length ? <EmptyState title="No updates yet" icon={<BedDouble className="size-8" aria-hidden />}>Counts you save appear here.</EmptyState>
                : (
                  <ul className="divide-y divide-[var(--border)]">
                    {events.data.items.map((e) => (
                      <li key={e.id} className="flex items-start justify-between gap-3 px-5 py-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{names.resource(e.resource_code)}</p>
                          <p className="text-xs text-[var(--text-muted)]">
                            {e.status === 'APPLIED' && e.payload.total_capacity !== undefined
                              ? `${Math.max(0, (e.payload.total_capacity ?? 0) - (e.payload.out_of_service ?? 0) - (e.payload.occupied ?? 0) - (e.payload.reserved ?? 0))} available of ${e.payload.total_capacity}`
                              : e.error_message ?? '—'}
                            {' · '}{sourceLabel(e.source)} · {timeAgo(e.received_at)}
                          </p>
                        </div>
                        <EventStatusBadge status={e.status} />
                      </li>
                    ))}
                  </ul>
                )}
          </Card>
        </div>
      </div>
    </div>
  );
}
