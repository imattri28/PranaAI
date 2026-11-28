import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowRight, ChevronLeft, ChevronRight, History as HistoryIcon } from 'lucide-react';
import { get, qs } from '@/lib/api';
import { dateTime, timeAgo } from '@/lib/format';
import { useDocumentTitle, useLiveInvalidation } from '@/lib/hooks';
import { Button, Card, CardHeader, EmptyState, ErrorState, Field, PageHeader, Select, Spinner, Table, sourceLabel } from '@/components/ui';
import { useHospital } from './context';
import { hk, k, useNames, useResources, type EventStatus, type ResourceEvent } from './_parts/api';
import { EventStatusBadge } from './_parts/ui';

const PAGE = 25;
const COUNTS = [
  { key: 'total_capacity', label: 'Total' },
  { key: 'out_of_service', label: 'Out of svc' },
  { key: 'occupied', label: 'Occupied' },
  { key: 'reserved', label: 'Reserved' },
] as const;

const STATUS_HELP: Record<EventStatus, string> = {
  APPLIED: 'Accepted and now the current figure',
  DUPLICATE: 'Same event received again; ignored',
  OUTDATED: 'Older than the current figure; recorded but not applied',
  REJECTED: 'Failed validation; nothing changed',
};

type Counts = { total_capacity?: number | null; out_of_service?: number | null; occupied?: number | null; reserved?: number | null };
function availableOf(v: Counts | null | undefined) {
  if (!v || v.total_capacity === undefined || v.total_capacity === null) return null;
  return (v.total_capacity ?? 0) - (v.out_of_service ?? 0) - (v.occupied ?? 0) - (v.reserved ?? 0);
}

function Diff({ e }: { e: ResourceEvent }) {
  const before = e.previous;
  const showBefore = e.status === 'APPLIED' && before && (before.version ?? 0) > 0 && before.reported_at !== null;
  const availBefore = showBefore ? availableOf(before) : null;
  const availAfter = availableOf(e.payload);
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs tabular-nums">
      {COUNTS.map(({ key, label }) => {
        const a = e.payload[key];
        const b = showBefore ? before?.[key] : undefined;
        const changed = b !== undefined && a !== undefined && a !== b;
        return (
          <div key={key} className="contents">
            <dt className="text-[var(--text-faint)]">{label}</dt>
            <dd className={changed ? 'font-semibold text-[var(--text-main)]' : 'text-[var(--text-muted)]'}>
              {b !== undefined && changed ? <>{b} <ArrowRight className="inline size-3" aria-label="to" /> {a ?? '—'}</> : (a ?? '—')}
            </dd>
          </div>
        );
      })}
      <div className="contents">
        <dt className="font-medium text-[var(--text-faint)]">Available</dt>
        <dd className="font-semibold">
          {availBefore !== null && availBefore !== availAfter ? <>{availBefore} <ArrowRight className="inline size-3" aria-label="to" /> {availAfter}</> : (availAfter ?? '—')}
        </dd>
      </div>
    </dl>
  );
}

export default function History() {
  const { hospital } = useHospital();
  useDocumentTitle('Update history');
  const names = useNames();
  const resources = useResources(hospital.id);
  const [resource, setResource] = useState('');
  const [status, setStatus] = useState<'' | EventStatus>('');
  const [offset, setOffset] = useState(0);
  const filters = { resource, status, offset };
  const q = useQuery({
    queryKey: hk.events(hospital.id, filters),
    placeholderData: keepPreviousData,
    queryFn: () => get<{ items: ResourceEvent[]; total: number }>(`/hospitals/${hospital.id}/resource-events${qs({
      resource_code: resource || undefined, status: status || undefined, limit: PAGE, offset,
    })}`),
  });
  useLiveInvalidation(['resource.updated'], [k(hk.events(hospital.id))]);

  const total = q.data?.total ?? 0;
  const resourceOptions = (resources.data ?? []).map((r) => ({ code: r.resource_code, name: r.name }));
  const catalogueExtra = (names.catalogue?.resource_types ?? []).filter((t) => !resourceOptions.some((o) => o.code === t.code));

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hospital.name} title="Update history"
        description="Every update to bed and equipment counts, from this portal, CSV files and connected systems, including rejected and duplicate submissions." />

      <Card>
        <CardHeader title={<span className="inline-flex items-center gap-2"><HistoryIcon className="size-4" aria-hidden />{total} event{total === 1 ? '' : 's'}</span>}
          actions={
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-52">
                <Field label="Resource" htmlFor="h-res">
                  <Select id="h-res" className="h-9" value={resource} onChange={(e) => { setResource(e.target.value); setOffset(0); }}>
                    <option value="">All resources</option>
                    {resourceOptions.map((o) => <option key={o.code} value={o.code}>{o.name}</option>)}
                    {catalogueExtra.length > 0 && (
                      <optgroup label="Not currently tracked">
                        {catalogueExtra.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
                      </optgroup>
                    )}
                  </Select>
                </Field>
              </div>
              <div className="w-44">
                <Field label="Result" htmlFor="h-status">
                  <Select id="h-status" className="h-9" value={status} onChange={(e) => { setStatus(e.target.value as '' | EventStatus); setOffset(0); }}>
                    <option value="">All results</option>
                    <option value="APPLIED">Applied</option>
                    <option value="REJECTED">Rejected</option>
                    <option value="OUTDATED">Outdated</option>
                    <option value="DUPLICATE">Duplicate</option>
                  </Select>
                </Field>
              </div>
            </div>
          } />
        {q.isLoading ? <Spinner label="Loading history" /> : q.error ? <div className="p-5"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>
          : !q.data?.items.length ? (
            <EmptyState title={resource || status ? 'No events match these filters' : 'No updates recorded yet'}
              action={(resource || status) && <Button size="sm" variant="secondary" onClick={() => { setResource(''); setStatus(''); setOffset(0); }}>Clear filters</Button>}>
              {resource || status ? undefined : 'Counts saved in the portal, uploaded by CSV or sent by your systems appear here.'}
            </EmptyState>
          ) : (
            <>
              <Table className={q.isPlaceholderData ? 'opacity-60' : undefined}>
                <thead>
                  <tr>
                    <th scope="col">Received</th>
                    <th scope="col">Resource</th>
                    <th scope="col">Result</th>
                    <th scope="col">Counts</th>
                    <th scope="col">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.items.map((e) => (
                    <tr key={e.id} className="align-top">
                      <td className="whitespace-nowrap">
                        <p className="text-sm">{dateTime(e.received_at)}</p>
                        <p className="text-xs text-[var(--text-faint)]">{timeAgo(e.received_at)}</p>
                        {e.source_timestamp && <p className="text-xs text-[var(--text-faint)]">Source time {dateTime(e.source_timestamp)}</p>}
                      </td>
                      <td>
                        <p className="font-medium">{names.resource(e.resource_code)}</p>
                        {e.resulting_version !== null && <p className="text-xs text-[var(--text-faint)]">Version {e.resulting_version}</p>}
                      </td>
                      <td>
                        <EventStatusBadge status={e.status} />
                        <p className="mt-1 max-w-[14rem] text-xs text-[var(--text-muted)]">{STATUS_HELP[e.status]}</p>
                        {e.error_message && (
                          <p className="mt-1 max-w-[16rem] text-xs text-[var(--critical-ink)]">
                            {e.error_code && <code className="mr-1">{e.error_code}</code>}{e.error_message}
                          </p>
                        )}
                      </td>
                      <td><Diff e={e} /></td>
                      <td>
                        <p className="text-sm capitalize">{sourceLabel(e.source)}</p>
                        {e.external_event_id && <p className="max-w-[12rem] truncate font-mono text-xs text-[var(--text-faint)]" title={e.external_event_id}>{e.external_event_id}</p>}
                        {e.payload.notes && <p className="max-w-[12rem] text-xs text-[var(--text-muted)]">{e.payload.notes}</p>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-5 py-3 text-sm">
                <p className="text-[var(--text-muted)]" aria-live="polite">
                  {offset + 1}–{Math.min(offset + PAGE, total)} of {total}
                </p>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" icon={<ChevronLeft className="size-4" aria-hidden />} disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - PAGE))}>Newer</Button>
                  <Button size="sm" variant="secondary" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>
                    Older <ChevronRight className="size-4" aria-hidden />
                  </Button>
                </div>
              </nav>
            </>
          )}
      </Card>
    </div>
  );
}
