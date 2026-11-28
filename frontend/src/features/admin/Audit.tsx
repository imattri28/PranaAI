import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ChevronDown, ChevronRight, FileClock, Filter, RotateCcw } from 'lucide-react';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, PageHeader, Select, Spinner, Table } from '@/components/ui';
import { get, qs } from '@/lib/api';
import { useDocumentTitle } from '@/lib/hooks';
import { dateTime, humanize, localInputToIso } from '@/lib/format';
import { AuditChainVerify } from './_parts/audit';
import { adminKeys, useHospitalDirectory } from './_parts/data';
import type { AuditEntry } from './_parts/types';
import { CopyButton, JsonDiff, ObjectView, Pagination, shortId } from './_parts/ui';

const LIMIT = 50;
const ACTION_PREFIXES = ['hospital.', 'user.', 'role.', 'session.', 'platform_admin.', 'resource.', 'service.', 'department.', 'doctor.', 'shift.', 'referral.', 'integration.', 'import.', 'freshness.', 'consent.', 'patient.'];
const ENTITY_TYPES = ['hospital', 'user', 'doctor', 'duty_shift', 'department', 'hospital_service', 'resource_inventory', 'freshness_policy', 'referral', 'integration_client', 'import_batch', 'consent', 'patient_profile'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const filterSchema = z.object({
  action: z.string().trim().max(80, 'Up to 80 characters'),
  entity_type: z.string().trim().max(48),
  hospital_id: z.string(),
  actor_id: z.string().trim().max(64, 'Up to 64 characters'),
  since: z.string().refine((v) => !v || !Number.isNaN(new Date(v).getTime()), 'Enter a valid date and time'),
});
type Filters = z.infer<typeof filterSchema>;
const EMPTY: Filters = { action: '', entity_type: '', hospital_id: '', actor_id: '', since: '' };

const ACTOR_TONE: Record<string, 'primary' | 'info' | 'neutral'> = { USER: 'primary', INTEGRATION: 'info', SYSTEM: 'neutral' };

export default function Audit() {
  useDocumentTitle('Audit log');
  const dir = useHospitalDirectory();
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const form = useForm<Filters>({ resolver: zodResolver(filterSchema), defaultValues: EMPTY });

  const params = {
    action: applied.action || undefined, entity_type: applied.entity_type || undefined, hospital_id: applied.hospital_id || undefined,
    actor_id: applied.actor_id || undefined, since: applied.since ? localInputToIso(applied.since) : undefined, limit: LIMIT, offset,
  };
  const q = useQuery({
    queryKey: adminKeys.auditList(params),
    queryFn: () => get<{ total: number; items: AuditEntry[] }>(`/admin/audit${qs(params)}`),
    placeholderData: keepPreviousData,
  });
  const activeCount = Object.values(applied).filter(Boolean).length;
  const toggle = (id: number) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const filterBy = (patch: Partial<Filters>) => { const next = { ...applied, ...patch }; form.reset(next); setApplied(next); setOffset(0); };

  return (
    <>
      <PageHeader eyebrow="Platform administration" title="Audit log"
        description="Append-only, hash-chained record of every privileged action. Each entry's hash covers its content and the previous entry's hash."
        actions={<AuditChainVerify compact />} />
      <Card className="mb-4">
        <form className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6" noValidate
          onSubmit={form.handleSubmit((v) => { setApplied(v); setOffset(0); setOpen(new Set()); })}>
          <Field label="Action starts with" htmlFor="af-action" error={form.formState.errors.action?.message}>
            <Input id="af-action" list="af-action-list" placeholder="e.g. hospital." {...form.register('action')} />
            <datalist id="af-action-list">{ACTION_PREFIXES.map((a) => <option key={a} value={a} />)}</datalist>
          </Field>
          <Field label="Entity type" htmlFor="af-entity" error={form.formState.errors.entity_type?.message}>
            <Select id="af-entity" {...form.register('entity_type')}>
              <option value="">Any</option>
              {ENTITY_TYPES.map((t) => <option key={t} value={t}>{humanize(t)}</option>)}
            </Select>
          </Field>
          <Field label="Hospital" htmlFor="af-hospital">
            <Select id="af-hospital" {...form.register('hospital_id')} disabled={dir.isLoading}>
              <option value="">Any hospital</option>
              {(dir.data ?? []).map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </Select>
          </Field>
          <Field label="Actor ID" htmlFor="af-actor" error={form.formState.errors.actor_id?.message}>
            <Input id="af-actor" placeholder="User or client UUID" className="font-mono" {...form.register('actor_id')} />
          </Field>
          <Field label="Since" htmlFor="af-since" error={form.formState.errors.since?.message}>
            <Input id="af-since" type="datetime-local" {...form.register('since')} />
          </Field>
          <div className="flex items-end gap-2">
            <Button type="submit" icon={<Filter className="size-4" aria-hidden />}>Apply</Button>
            {activeCount > 0 && <Button type="button" variant="ghost" icon={<RotateCcw className="size-4" aria-hidden />} onClick={() => filterBy(EMPTY)}>Reset</Button>}
          </div>
        </form>
      </Card>

      <Card>
        <CardHeader title="Events" subtitle={q.data ? `${q.data.total.toLocaleString('en-IN')} matching event${q.data.total === 1 ? '' : 's'}${activeCount ? ` · ${activeCount} filter${activeCount === 1 ? '' : 's'} applied` : ''}, newest first` : undefined} />
        {q.isLoading ? <Spinner label="Loading audit log" />
          : q.isError ? <div className="p-5"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>
            : !q.data?.items.length ? <EmptyState title="No events match" icon={<FileClock className="size-8" aria-hidden />}>{activeCount ? 'Adjust or reset the filters.' : 'Privileged actions will be recorded here.'}</EmptyState> : (
              <>
                <Table className={q.isPlaceholderData ? 'opacity-60' : undefined}>
                  <thead><tr><th scope="col"><span className="sr-only">Expand</span></th><th scope="col">#</th><th scope="col">When</th><th scope="col">Action</th><th scope="col">Entity</th><th scope="col">Actor</th><th scope="col">Hospital</th><th scope="col">Hash</th></tr></thead>
                  <tbody>
                    {q.data.items.map((e) => {
                      const expanded = open.has(e.id);
                      const hosp = e.hospital_id ? dir.byId.get(e.hospital_id) : undefined;
                      return (
                        <Fragment key={e.id}>
                          <tr className={expanded ? 'bg-[var(--bg-card-subtle)]' : undefined}>
                            <td className="w-10">
                              <button type="button" onClick={() => toggle(e.id)} aria-expanded={expanded} aria-controls={`audit-${e.id}`}
                                aria-label={`${expanded ? 'Hide' : 'Show'} details for event ${e.id}`} className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-card)]">
                                {expanded ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
                              </button>
                            </td>
                            <td className="text-xs tabular-nums text-[var(--text-faint)]">{e.id}</td>
                            <td className="whitespace-nowrap text-xs">{dateTime(e.occurred_at)}</td>
                            <td>
                              <button type="button" className="font-mono text-xs text-[var(--text-main)] hover:text-[var(--primary)] hover:underline" title="Filter by this action" onClick={() => filterBy({ action: e.action })}>{e.action}</button>
                            </td>
                            <td className="text-xs">
                              <button type="button" className="hover:text-[var(--primary)] hover:underline" title="Filter by this entity type" onClick={() => filterBy({ entity_type: e.entity_type })}>{humanize(e.entity_type)}</button>
                              {e.entity_id && <div className="font-mono text-[var(--text-faint)]" title={e.entity_id}>{shortId(e.entity_id)}</div>}
                            </td>
                            <td className="text-xs">
                              <Badge tone={ACTOR_TONE[e.actor_type] ?? 'neutral'}>{humanize(e.actor_type)}</Badge>
                              {e.actor_id && <button type="button" className="mt-0.5 block font-mono text-[var(--text-faint)] hover:text-[var(--primary)] hover:underline" title={`Filter by actor ${e.actor_id}`} onClick={() => filterBy({ actor_id: e.actor_id! })}>{shortId(e.actor_id)}</button>}
                            </td>
                            <td className="text-xs">{e.hospital_id ? (hosp ? <Link to={`/admin/hospitals/${hosp.id}`} className="text-[var(--primary)] hover:underline">{hosp.name}</Link> : <span className="font-mono" title={e.hospital_id}>{shortId(e.hospital_id)}</span>) : <span className="text-[var(--text-faint)]">—</span>}</td>
                            <td><code className="text-xs text-[var(--text-muted)]" title={e.hash}>{e.hash.slice(0, 10)}…</code></td>
                          </tr>
                          {expanded && (
                            <tr id={`audit-${e.id}`} className="bg-[var(--bg-card-subtle)]">
                              <td colSpan={8} className="!pt-0">
                                <div className="space-y-4 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-card)] p-4">
                                  <div>
                                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-faint)]">Changes</p>
                                    <JsonDiff before={e.before} after={e.after} />
                                  </div>
                                  <div className="grid gap-4 md:grid-cols-2">
                                    <div>
                                      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--text-faint)]">Metadata</p>
                                      <ObjectView value={e.meta} />
                                    </div>
                                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
                                      <dt className="text-[var(--text-faint)]">Entity ID</dt><dd className="break-all font-mono">{e.entity_id ?? '—'}</dd>
                                      <dt className="text-[var(--text-faint)]">Actor ID</dt><dd className="break-all font-mono">{e.actor_id ?? '—'}</dd>
                                      <dt className="text-[var(--text-faint)]">Request ID</dt><dd className="break-all font-mono">{e.request_id ?? '—'}</dd>
                                      <dt className="text-[var(--text-faint)]">IP address</dt><dd className="font-mono">{e.ip ?? '—'}</dd>
                                      <dt className="text-[var(--text-faint)]">Hash</dt>
                                      <dd className="flex flex-wrap items-center gap-2"><code className="break-all">{e.hash}</code><CopyButton value={e.hash} label="Copy hash" /></dd>
                                    </dl>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </Table>
                <Pagination total={q.data.total} limit={LIMIT} offset={offset} onChange={(o) => { setOffset(o); setOpen(new Set()); }} />
              </>
            )}
      </Card>
      {applied.actor_id && !UUID_RE.test(applied.actor_id) && <p className="mt-2 text-xs text-[var(--text-muted)]">Actor IDs are matched exactly; user and integration-client IDs are UUIDs.</p>}
    </>
  );
}
