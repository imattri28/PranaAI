import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Database, GitBranch, RefreshCw, Server, XCircle } from 'lucide-react';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, Spinner, Table } from '@/components/ui';
import { get, qs } from '@/lib/api';
import { useDocumentTitle } from '@/lib/hooks';
import { humanize, time, timeAgo } from '@/lib/format';
import { healthMeta, IntegrationHealthBadge } from '@/features/command/_parts/ui';
import { AuditChainVerify } from './_parts/audit';
import { adminKeys, useAdminIntegrations, useHospitalCount, usePlatformHealth } from './_parts/data';
import type { AuditEntry, HealthCheck, VerificationStatus } from './_parts/types';
import { shortId, VerificationChip } from './_parts/ui';

export default function PlatformHealth() {
  useDocumentTitle('Platform health');
  const health = usePlatformHealth();
  return (
    <>
      <PageHeader eyebrow="Platform administration" title="Platform health"
        description="Service dependencies, onboarding workload, hospital integrations and audit integrity at a glance."
        actions={<Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => health.refetch()} loading={health.isFetching && !health.isLoading}>Re-check</Button>} />
      <div className="space-y-6">
        <SystemCard />
        <div className="grid gap-6 lg:grid-cols-2">
          <OnboardingCard />
          <IntegrationsCard />
        </div>
        <div className="grid gap-6 lg:grid-cols-3">
          <Card>
            <CardHeader title="Audit integrity" subtitle="The audit log is append-only and hash-chained." />
            <div className="p-5"><AuditChainVerify /></div>
          </Card>
          <RecentAudit />
        </div>
      </div>
    </>
  );
}

function CheckRow({ icon, label, check, detail }: { icon: ReactNode; label: string; check: HealthCheck | undefined; detail?: ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-3 px-5 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="text-[var(--text-faint)]" aria-hidden>{icon}</span>
        <div className="min-w-0">
          <p className="text-sm font-medium text-[var(--text-main)]">{label}</p>
          {detail && <p className="text-xs text-[var(--text-faint)]">{detail}</p>}
        </div>
      </div>
      {!check ? <Badge>Not configured</Badge>
        : check.ok ? <Badge tone="success" icon={<CheckCircle2 className="size-3.5" aria-hidden />}>Operational</Badge>
          : <Badge tone="danger" icon={<XCircle className="size-3.5" aria-hidden />}>Failing{check.error ? ` · ${check.error}` : ''}</Badge>}
    </li>
  );
}

function SystemCard() {
  const q = usePlatformHealth();
  const d = q.data;
  return (
    <Card>
      <CardHeader title="System" subtitle={d ? `Version ${d.version} · ${humanize(d.environment)} environment · checked ${time(new Date(q.dataUpdatedAt).toISOString())}` : 'Liveness and dependency checks'}
        actions={d && (d.status === 'ok' ? <Badge tone="success" icon={<CheckCircle2 className="size-3.5" aria-hidden />}>All systems operational</Badge> : <Badge tone="danger" icon={<XCircle className="size-3.5" aria-hidden />}>Degraded</Badge>)} />
      {q.isLoading ? <Spinner label="Checking services" /> : q.isError ? <div className="p-5"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div> : d && (
        <ul className="grid divide-y divide-[var(--border)] md:grid-cols-3 md:divide-x md:divide-y-0">
          <CheckRow icon={<Database className="size-4" />} label="Database" check={d.checks.database}
            detail={d.checks.database?.latency_ms !== undefined ? `Round trip ${d.checks.database.latency_ms} ms` : undefined} />
          <li className="flex items-center justify-between gap-3 px-5 py-3">
            <div className="flex items-center gap-3"><GitBranch className="size-4 text-[var(--text-faint)]" aria-hidden />
              <div><p className="text-sm font-medium">Schema migration</p><p className="text-xs text-[var(--text-faint)]">Applied Alembic revision</p></div></div>
            {d.checks.database?.migration ? <Badge tone="primary">{d.checks.database.migration}</Badge> : <Badge tone="warning">Unknown</Badge>}
          </li>
          <CheckRow icon={<Server className="size-4" />} label="Redis (cache, rate limits, realtime)" check={d.checks.redis}
            detail={d.checks.redis ? undefined : 'No REDIS_URL set — in-process fallbacks are in use'} />
        </ul>
      )}
    </Card>
  );
}

function QueueTile({ status, highlight }: { status: VerificationStatus; highlight?: boolean }) {
  const q = useHospitalCount(status);
  return (
    <Link to={`/admin/hospitals?status=${status}`} className="block rounded-[var(--radius-sm)] border border-[var(--border)] p-4 hover:border-[var(--border-hover)] hover:bg-[var(--bg-card-subtle)]">
      <VerificationChip status={status} />
      <p className={`mt-2 text-2xl font-semibold tabular-nums ${highlight && q.data ? 'text-[var(--urgent-ink)]' : 'text-[var(--text-main)]'}`}>
        {q.isLoading ? '…' : q.isError ? '—' : q.data}
      </p>
      {q.isError && <p className="text-xs text-[var(--critical-ink)]">Could not load</p>}
    </Link>
  );
}

function OnboardingCard() {
  return (
    <Card>
      <CardHeader title="Hospital onboarding queue" subtitle="Applications awaiting a decision"
        actions={<Link to="/admin/hospitals" className="text-sm font-medium text-[var(--primary)] hover:underline">Open queue</Link>} />
      <div className="grid grid-cols-2 gap-3 p-5">
        <QueueTile status="PENDING" highlight />
        <QueueTile status="UNDER_REVIEW" highlight />
        <QueueTile status="VERIFIED" />
        <QueueTile status="SUSPENDED" />
      </div>
    </Card>
  );
}

function IntegrationsCard() {
  const q = useAdminIntegrations();
  const counts = (q.data ?? []).reduce<Record<string, number>>((acc, c) => ({ ...acc, [c.health]: (acc[c.health] ?? 0) + 1 }), {});
  const entries = Object.entries(counts).sort((a, b) => healthMeta(a[0]).order - healthMeta(b[0]).order);
  return (
    <Card>
      <CardHeader title="Hospital integrations" subtitle={q.data ? `${q.data.length} API / HMIS client${q.data.length === 1 ? '' : 's'} platform-wide` : undefined}
        actions={<Link to="/admin/integrations" className="text-sm font-medium text-[var(--primary)] hover:underline">View all</Link>} />
      {q.isLoading ? <Spinner /> : q.isError ? <div className="p-5"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>
        : entries.length === 0 ? <EmptyState title="No integrations registered">Hospitals are reporting through the portal and file uploads only.</EmptyState> : (
          <ul className="divide-y divide-[var(--border)]">
            {entries.map(([h, n]) => (
              <li key={h} className="flex items-center justify-between px-5 py-3">
                <div><IntegrationHealthBadge health={h} /><p className="mt-1 text-xs text-[var(--text-faint)]">{healthMeta(h).hint}</p></div>
                <span className="text-lg font-semibold tabular-nums">{n}</span>
              </li>
            ))}
          </ul>
        )}
    </Card>
  );
}

function RecentAudit() {
  const q = useQuery({
    queryKey: adminKeys.auditList({ recent: true }),
    queryFn: () => get<{ total: number; items: AuditEntry[] }>(`/admin/audit${qs({ limit: 8 })}`),
    refetchInterval: 60_000,
  });
  return (
    <Card className="lg:col-span-2">
      <CardHeader title="Recent audit events" subtitle={q.data ? `${q.data.total.toLocaleString('en-IN')} events recorded` : undefined}
        actions={<Link to="/admin/audit" className="text-sm font-medium text-[var(--primary)] hover:underline">Open audit log</Link>} />
      {q.isLoading ? <Spinner /> : q.isError ? <div className="p-5"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>
        : !q.data?.items.length ? <EmptyState title="No audit events yet" /> : (
          <Table>
            <thead><tr><th scope="col">When</th><th scope="col">Action</th><th scope="col">Entity</th><th scope="col">Actor</th></tr></thead>
            <tbody>
              {q.data.items.map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap text-xs" title={e.occurred_at}>{timeAgo(e.occurred_at)}</td>
                  <td><code className="text-xs">{e.action}</code></td>
                  <td className="text-xs text-[var(--text-muted)]">{humanize(e.entity_type)} {e.entity_id && <span className="font-mono">{shortId(e.entity_id)}</span>}</td>
                  <td className="text-xs text-[var(--text-muted)]">{humanize(e.actor_type)} <span className="font-mono">{shortId(e.actor_id)}</span></td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
    </Card>
  );
}
