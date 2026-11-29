import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PlugZap, RefreshCw } from 'lucide-react';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, PageHeader, Spinner, Table, Tabs } from '@/components/ui';
import { useDocumentTitle } from '@/lib/hooks';
import { dateTime, humanize, timeAgo } from '@/lib/format';
import { healthMeta, IntegrationHealthBadge } from '@/features/command/_parts/ui';
import { useAdminIntegrations, useHospitalDirectory } from './_parts/data';
import type { IntegrationHealth } from './_parts/types';

type Filter = 'ALL' | 'ATTENTION' | 'HEALTHY' | 'REVOKED';
const ATTENTION = ['SILENT', 'DELAYED', 'NEVER_CONNECTED'];

function lastSuccessMs(c: IntegrationHealth) {
  return c.last_success_at ? new Date(c.last_success_at).getTime() : 0;
}

export default function Integrations() {
  useDocumentTitle('Integrations');
  const q = useAdminIntegrations();
  const dir = useHospitalDirectory();
  const [filter, setFilter] = useState<Filter>('ALL');
  const [search, setSearch] = useState('');

  const rows = useMemo(() => {
    const all = [...(q.data ?? [])].sort((a, b) => healthMeta(a.health).order - healthMeta(b.health).order || lastSuccessMs(a) - lastSuccessMs(b));
    const term = search.trim().toLowerCase();
    return all.filter((c) => {
      if (filter === 'ATTENTION' && !ATTENTION.includes(c.health)) return false;
      if (filter === 'HEALTHY' && c.health !== 'HEALTHY') return false;
      if (filter === 'REVOKED' && c.health !== 'REVOKED') return false;
      if (!term) return true;
      const hn = dir.byId.get(c.hospital_id)?.name ?? '';
      return [c.name, c.vendor ?? '', c.key_prefix, hn].some((s) => s.toLowerCase().includes(term));
    });
  }, [q.data, filter, search, dir.byId]);

  const counts = (q.data ?? []).reduce<Record<string, number>>((acc, c) => ({ ...acc, [c.health]: (acc[c.health] ?? 0) + 1 }), {});
  const attention = ATTENTION.reduce((s, k) => s + (counts[k] ?? 0), 0);

  return (
    <>
      <PageHeader eyebrow="Platform administration" title="Integrations"
        description="Health of every hospital API key and HMIS connector, worst first. Health compares the last successful sync with the client's expected interval."
        actions={<Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => q.refetch()} loading={q.isFetching && !q.isLoading}>Refresh</Button>} />
      {q.isLoading ? <Spinner label="Loading integrations" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {['SILENT', 'DELAYED', 'NEVER_CONNECTED', 'HEALTHY', 'REVOKED'].map((h) => (
              <Card key={h} className="p-4">
                <IntegrationHealthBadge health={h} />
                <p className="mt-2 text-2xl font-semibold tabular-nums">{counts[h] ?? 0}</p>
                <p className="text-xs text-[var(--text-faint)]">{healthMeta(h).hint}</p>
              </Card>
            ))}
          </div>
          <Card>
            <CardHeader title="Clients" subtitle={`${q.data?.length ?? 0} registered · ${attention} need attention`}
              actions={<Tabs<Filter> value={filter} onChange={setFilter} items={[
                { value: 'ALL', label: 'All' }, { value: 'ATTENTION', label: `Needs attention (${attention})` },
                { value: 'HEALTHY', label: 'Healthy' }, { value: 'REVOKED', label: 'Revoked' },
              ]} />} />
            <div className="border-b border-[var(--border)] px-5 py-3">
              <div className="max-w-sm"><Field label="Search" htmlFor="int-search">
                <Input id="int-search" type="search" placeholder="Hospital, client name, vendor or key prefix" value={search} onChange={(e) => setSearch(e.target.value)} />
              </Field></div>
            </div>
            {rows.length === 0 ? (
              <EmptyState title={q.data?.length ? 'No clients match' : 'No integrations registered'} icon={<PlugZap className="size-8" aria-hidden />}>
                {q.data?.length ? 'Try another filter or search term.' : 'Hospital administrators create API keys from their portal. Until then hospitals report through the portal and file uploads.'}
              </EmptyState>
            ) : (
              <Table>
                <thead>
                  <tr><th scope="col">Hospital</th><th scope="col">Client</th><th scope="col">Health</th><th scope="col">Last success</th><th scope="col">Events (24 h)</th><th scope="col">Last error</th><th scope="col">Key</th></tr>
                </thead>
                <tbody>
                  {rows.map((c) => {
                    const h = dir.byId.get(c.hospital_id);
                    const ev = Object.entries(c.events_24h);
                    return (
                      <tr key={c.id} className="align-top">
                        <td>
                          {h ? <Link to={`/admin/hospitals/${h.id}`} className="font-medium text-[var(--primary)] hover:underline">{h.name}</Link>
                            : <span className="font-mono text-xs text-[var(--text-muted)]" title={c.hospital_id}>{dir.isLoading ? 'Loading…' : `Hospital ${c.hospital_id.slice(0, 8)}…`}</span>}
                          {h && <div className="text-xs text-[var(--text-faint)]">{h.district.name}</div>}
                        </td>
                        <td>
                          <div className="font-medium">{c.name}</div>
                          <div className="text-xs text-[var(--text-faint)]">{c.kind === 'HMIS_AGENT' ? 'HMIS agent' : 'REST API'}{c.vendor ? ` · ${c.vendor}` : ''} · every {c.expected_interval_minutes} min</div>
                        </td>
                        <td><IntegrationHealthBadge health={c.health} /></td>
                        <td className="whitespace-nowrap text-xs" title={c.last_success_at ? dateTime(c.last_success_at) : undefined}>{c.last_success_at ? timeAgo(c.last_success_at) : <span className="text-[var(--text-faint)]">Never</span>}</td>
                        <td>{ev.length === 0 ? <span className="text-xs text-[var(--text-faint)]">None</span> : (
                          <div className="flex flex-wrap gap-1">{ev.map(([s, n]) => <Badge key={s} tone={s === 'APPLIED' ? 'success' : s === 'REJECTED' ? 'danger' : 'neutral'}>{n} {humanize(s).toLowerCase()}</Badge>)}</div>
                        )}</td>
                        <td className="max-w-xs text-xs">{c.last_error ? <><p className="break-words text-[var(--critical-ink)]">{c.last_error}</p><p className="text-[var(--text-faint)]">{timeAgo(c.last_error_at)}</p></> : <span className="text-[var(--text-faint)]">None</span>}</td>
                        <td className="text-xs">
                          <code>{c.key_prefix}…</code>
                          <div className="text-[var(--text-faint)]">{c.expires_at ? `Expires ${dateTime(c.expires_at)}` : 'No expiry'}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
          </Card>
          {dir.isError && <p className="text-xs text-[var(--text-muted)]">Hospital names could not be loaded; showing hospital IDs instead.</p>}
        </div>
      )}
    </>
  );
}
