import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileUp, KeyRound, Plus, RefreshCw, ShieldOff, Terminal } from 'lucide-react';
import { API_BASE, ApiError, api, get, post } from '@/lib/api';
import { dateTime, timeAgo } from '@/lib/format';
import { useDocumentTitle } from '@/lib/hooks';
import {
  Alert, Badge, Button, Card, CardHeader, Checkbox, Dialog, EmptyState, ErrorState, Field, Input, PageHeader, Select,
  Spinner, Table,
} from '@/components/ui';
import { useHospital } from './context';
import {
  CSV_COLUMNS, INTEGRATION_SCOPES, hk, type ImportBatch, type ImportKind, type IntegrationClient,
} from './_parts/api';
import { ConfirmDialog, CopyButton, HEALTH_META, HealthBadge, SecretField, ServerError, applyServerErrors } from './_parts/ui';

const KIND_LABEL: Record<ImportKind, string> = { RESOURCES: 'Beds & equipment', SERVICES: 'Services', DOCTORS: 'Doctors', SCHEDULES: 'Duty schedules' };

// ---------------------------------------------------------------- key reveal
function KeyRevealDialog({ reveal, onClose }: { reveal: { title: string; key: string; prefix: string } | null; onClose: () => void }) {
  const [stored, setStored] = useState(false);
  useEffect(() => { setStored(false); }, [reveal]);
  return (
    <Dialog open={!!reveal} onClose={onClose} title={reveal?.title ?? 'API key'}
      footer={<Button onClick={onClose} disabled={!stored}>Done</Button>}>
      {reveal && (
        <div className="space-y-4">
          <Alert tone="warning" title="Copy this key now">
            It is shown only once. Prana AI stores only a hash, so nobody (including our support team) can show it again.
            If it is lost, rotate the key to issue a new one.
          </Alert>
          <SecretField label={`API key (prefix ${reveal.prefix})`} value={reveal.key} />
          <p className="text-xs text-[var(--text-muted)]">Store it in your HMIS or integration server’s secret store. Never put it in a browser, a mobile app or source control.</p>
          <Checkbox label="I have stored this key securely" checked={stored} onChange={(e) => setStored(e.target.checked)} />
        </div>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- create client
const clientSchema = z.object({
  name: z.string().trim().min(3, 'Enter at least 3 characters').max(120),
  kind: z.enum(['REST_API', 'HMIS_AGENT']),
  vendor: z.string().trim().max(120),
  scopes: z.array(z.string()).min(1, 'Choose at least one permission'),
  expected_interval_minutes: z.coerce.number({ invalid_type_error: 'Enter a number of minutes' }).int('Whole minutes only').min(1, 'At least 1 minute').max(1440, 'At most 1440 minutes (24 hours)'),
  expires_in_days: z.coerce.number().int().min(1).max(730),
});
type ClientForm = z.infer<typeof clientSchema>;

function CreateClientDialog({ open, onClose, hospitalId, onCreated }: {
  open: boolean; onClose: () => void; hospitalId: string; onCreated: (key: string, prefix: string) => void;
}) {
  const qc = useQueryClient();
  const { register, handleSubmit, reset, setError, formState: { errors } } = useForm<ClientForm>({ resolver: zodResolver(clientSchema) });
  const create = useMutation({
    mutationFn: (v: ClientForm) => post<{ id: string; api_key: string; key_prefix: string }>(`/hospitals/${hospitalId}/integrations`, {
      name: v.name, kind: v.kind, vendor: v.vendor || null, scopes: v.scopes,
      expected_interval_minutes: v.expected_interval_minutes, expires_in_days: v.expires_in_days,
    }),
    onSuccess: (res) => { qc.invalidateQueries({ queryKey: hk.integrations(hospitalId) }); onClose(); onCreated(res.api_key, res.key_prefix); },
    onError: (e) => applyServerErrors(e, setError, ['name', 'kind', 'vendor', 'scopes', 'expected_interval_minutes', 'expires_in_days']),
  });
  useEffect(() => {
    if (open) {
      create.reset();
      reset({ name: '', kind: 'REST_API', vendor: '', scopes: ['resources:write'], expected_interval_minutes: 15, expires_in_days: 365 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <Dialog open={open} onClose={onClose} title="Create an API key"
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="client-form" loading={create.isPending}>Create key</Button>
      </>}>
      <form id="client-form" noValidate className="space-y-4" onSubmit={handleSubmit((v) => create.mutate(v))}>
        <Field label="Name" htmlFor="cl-name" required error={errors.name?.message} hint="Something your team will recognise, e.g. “eHospital HMIS – ward census”.">
          <Input id="cl-name" aria-invalid={!!errors.name} {...register('name')} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Connection type" htmlFor="cl-kind" required>
            <Select id="cl-kind" {...register('kind')}>
              <option value="REST_API">REST API (your system calls Prana AI)</option>
              <option value="HMIS_AGENT">HMIS connector agent</option>
            </Select>
          </Field>
          <Field label="Vendor" htmlFor="cl-vendor" error={errors.vendor?.message}>
            <Input id="cl-vendor" placeholder="e.g. NIC eHospital" {...register('vendor')} />
          </Field>
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Permissions <span className="text-[var(--critical)]" aria-hidden>*</span></legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {INTEGRATION_SCOPES.map((s) => (
              <Checkbox key={s.value} value={s.value} label={<span>{s.label}<code className="ml-1 text-xs text-[var(--text-faint)]">{s.value}</code></span>} {...register('scopes')} />
            ))}
          </div>
          {errors.scopes && <p role="alert" className="mt-1 text-xs text-[var(--critical-ink)]">{errors.scopes.message}</p>}
          <p className="mt-1 text-xs text-[var(--text-faint)]">Grant only what the system needs.</p>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Expected update interval (minutes)" htmlFor="cl-int" required error={errors.expected_interval_minutes?.message}
            hint="Health turns “delayed” after 2× and “silent” after 6× this interval.">
            <Input id="cl-int" inputMode="numeric" aria-invalid={!!errors.expected_interval_minutes} {...register('expected_interval_minutes')} />
          </Field>
          <Field label="Key expires after" htmlFor="cl-exp">
            <Select id="cl-exp" {...register('expires_in_days')}>
              <option value="90">90 days</option>
              <option value="180">180 days</option>
              <option value="365">1 year</option>
              <option value="730">2 years</option>
            </Select>
          </Field>
        </div>
        <ServerError error={create.error} />
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- clients card
function ClientsCard({ hospitalId }: { hospitalId: string }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: hk.integrations(hospitalId), refetchInterval: 60_000,
    queryFn: async () => (await get<{ items: IntegrationClient[] }>(`/hospitals/${hospitalId}/integrations`)).items,
  });
  const [creating, setCreating] = useState(false);
  const [reveal, setReveal] = useState<{ title: string; key: string; prefix: string } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'rotate' | 'revoke'; c: IntegrationClient } | null>(null);
  const rotate = useMutation({
    mutationFn: (id: string) => post<{ api_key: string; key_prefix: string }>(`/hospitals/${hospitalId}/integrations/${id}/rotate`),
    onSuccess: (res, id) => {
      const c = q.data?.find((x) => x.id === id);
      qc.invalidateQueries({ queryKey: hk.integrations(hospitalId) });
      setConfirm(null);
      setReveal({ title: `New key for ${c?.name ?? 'integration'}`, key: res.api_key, prefix: res.key_prefix });
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => post(`/hospitals/${hospitalId}/integrations/${id}/revoke`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: hk.integrations(hospitalId) }); setConfirm(null); },
  });
  const action = confirm?.kind === 'rotate' ? rotate : revoke;

  return (
    <Card>
      <CardHeader title="API keys" subtitle="Each connected system gets its own key, scoped to this hospital."
        actions={<Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>Create key</Button>} />
      {q.isLoading ? <Spinner label="Loading integrations" /> : q.error ? <div className="p-5"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>
        : !q.data?.length ? (
          <EmptyState title="No systems connected" icon={<KeyRound className="size-8" aria-hidden />}
            action={<Button size="sm" onClick={() => setCreating(true)}>Create your first key</Button>}>
            Connect your HMIS so bed and equipment counts update automatically, without anyone retyping them.
          </EmptyState>
        ) : (
          <Table className="[&_table]:min-w-[900px]">
            <thead>
              <tr>
                <th scope="col">System</th>
                <th scope="col">Health</th>
                <th scope="col">Last 24 hours</th>
                <th scope="col">Permissions</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {q.data.map((c) => {
                const ev = c.events_24h;
                const active = c.status === 'ACTIVE';
                return (
                  <tr key={c.id} className={active ? undefined : 'opacity-70'}>
                    <td className="align-top">
                      <p className="font-medium">{c.name}</p>
                      <p className="text-xs text-[var(--text-muted)]">{c.kind === 'HMIS_AGENT' ? 'HMIS connector' : 'REST API'}{c.vendor ? ` · ${c.vendor}` : ''}</p>
                      <p className="font-mono text-xs text-[var(--text-faint)]">{c.key_prefix}…</p>
                      {c.expires_at && <p className="text-xs text-[var(--text-faint)]">Expires {dateTime(c.expires_at)}</p>}
                    </td>
                    <td className="align-top">
                      <HealthBadge health={c.health} />
                      <p className="mt-1 text-xs text-[var(--text-muted)]">{HEALTH_META[c.health].hint}</p>
                      <p className="text-xs text-[var(--text-faint)]">
                        {c.last_success_at ? `Last success ${timeAgo(c.last_success_at)}` : 'Never succeeded'} · every {c.expected_interval_minutes} min expected
                      </p>
                    </td>
                    <td className="align-top text-sm">
                      <p className="tabular-nums">{ev.APPLIED ?? 0} applied · {ev.REJECTED ?? 0} rejected</p>
                      {(ev.DUPLICATE || ev.OUTDATED) ? <p className="text-xs text-[var(--text-faint)] tabular-nums">{ev.DUPLICATE ?? 0} duplicate · {ev.OUTDATED ?? 0} outdated</p> : null}
                      {c.last_error && (
                        <p className="mt-1 max-w-xs text-xs text-[var(--critical-ink)]">
                          Last error{c.last_error_at ? ` ${timeAgo(c.last_error_at)}` : ''}: {c.last_error}
                        </p>
                      )}
                    </td>
                    <td className="align-top">
                      <div className="flex max-w-[14rem] flex-wrap gap-1">{c.scopes.map((s) => <Badge key={s}><code>{s}</code></Badge>)}</div>
                    </td>
                    <td className="align-top">
                      {active && (
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="secondary" icon={<RefreshCw className="size-3.5" aria-hidden />}
                            onClick={() => { rotate.reset(); setConfirm({ kind: 'rotate', c }); }} aria-label={`Rotate key for ${c.name}`}>Rotate</Button>
                          <Button size="sm" variant="danger" icon={<ShieldOff className="size-3.5" aria-hidden />}
                            onClick={() => { revoke.reset(); setConfirm({ kind: 'revoke', c }); }} aria-label={`Revoke key for ${c.name}`}>Revoke</Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}

      <CreateClientDialog open={creating} onClose={() => setCreating(false)} hospitalId={hospitalId}
        onCreated={(key, prefix) => setReveal({ title: 'Your new API key', key, prefix })} />
      <KeyRevealDialog reveal={reveal} onClose={() => setReveal(null)} />
      <ConfirmDialog open={!!confirm} onClose={() => setConfirm(null)}
        title={confirm?.kind === 'rotate' ? `Rotate key for ${confirm.c.name}?` : `Revoke key for ${confirm?.c.name ?? ''}?`}
        confirmLabel={confirm?.kind === 'rotate' ? 'Issue new key' : 'Revoke key'} tone={confirm?.kind === 'rotate' ? 'primary' : 'danger'}
        loading={action.isPending} error={action.error} onConfirm={() => confirm && action.mutate(confirm.c.id)}>
        {confirm?.kind === 'rotate'
          ? <p>A new key is issued and the current key stops working immediately. Update the connected system with the new key straight away to avoid a gap in updates.</p>
          : <p>The key stops working immediately and cannot be re-enabled. Updates from this system will be refused until you create a new key.</p>}
      </ConfirmDialog>
    </Card>
  );
}

// ---------------------------------------------------------------- CSV import
function ImportStatus({ s }: { s: ImportBatch['status'] }) {
  const tone = s === 'COMMITTED' ? 'success' : s === 'FAILED' ? 'danger' : s === 'PREVIEWED' ? 'info' : 'neutral';
  const label = { COMMITTED: 'Applied', FAILED: 'Failed', PREVIEWED: 'Awaiting review', DISCARDED: 'Discarded' }[s];
  return <Badge tone={tone}>{label}</Badge>;
}

function cell(v: unknown) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  return String(v);
}

function ImportCard({ hospitalId }: { hospitalId: string }) {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<ImportKind>('RESOURCES');
  const [file, setFile] = useState<File | null>(null);
  const [batch, setBatch] = useState<ImportBatch | null>(null);
  const [confirmSkip, setConfirmSkip] = useState(false);
  const [done, setDone] = useState<ImportBatch | null>(null);

  const recent = useQuery({
    queryKey: hk.imports(hospitalId),
    queryFn: async () => (await get<{ items: ImportBatch[] }>(`/hospitals/${hospitalId}/imports`)).items,
  });
  const upload = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.append('kind', kind);
      fd.append('file', file!);
      return api<ImportBatch>(`/hospitals/${hospitalId}/imports`, { method: 'POST', form: fd, timeoutMs: 60_000 });
    },
    onSuccess: (b) => {
      setBatch(b); setDone(null); setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      qc.invalidateQueries({ queryKey: hk.imports(hospitalId) });
    },
  });
  const open = useMutation({
    mutationFn: (id: string) => get<ImportBatch>(`/hospitals/${hospitalId}/imports/${id}`),
    onSuccess: (b) => { setBatch(b); setDone(null); },
  });
  const commit = useMutation({
    mutationFn: (skip: boolean) => post<ImportBatch>(`/hospitals/${hospitalId}/imports/${batch!.id}/commit`, { skip_invalid: skip }),
    onSuccess: (b) => {
      setConfirmSkip(false); setBatch(null); setDone(b);
      qc.invalidateQueries({ queryKey: hk.all(hospitalId) });
      qc.invalidateQueries({ queryKey: ['my-hospitals'] });
    },
    onError: () => { setConfirmSkip(false); qc.invalidateQueries({ queryKey: hk.imports(hospitalId) }); },
  });
  const discard = useMutation({
    mutationFn: () => post<ImportBatch>(`/hospitals/${hospitalId}/imports/${batch!.id}/discard`),
    onSuccess: () => { setBatch(null); qc.invalidateQueries({ queryKey: hk.imports(hospitalId) }); },
  });

  const cols = batch ? CSV_COLUMNS[batch.kind] : [];
  const uploadErr = upload.error instanceof ApiError ? upload.error : null;
  const missing = uploadErr?.code === 'CSV_COLUMNS_MISSING' ? (uploadErr.details.missing as string[] | undefined) : undefined;

  return (
    <Card>
      <CardHeader title="CSV import" subtitle="Bulk-update counts, services, the doctor roster or schedules from a spreadsheet. You review every row before anything changes." />
      <div className="space-y-5 p-5">
        <form className="grid items-end gap-4 md:grid-cols-[14rem_1fr_auto]" noValidate
          onSubmit={(e) => { e.preventDefault(); if (file) upload.mutate(); }}>
          <Field label="What are you importing?" htmlFor="imp-kind">
            <Select id="imp-kind" value={kind} onChange={(e) => setKind(e.target.value as ImportKind)}>
              {(Object.keys(KIND_LABEL) as ImportKind[]).map((k2) => <option key={k2} value={k2}>{KIND_LABEL[k2]}</option>)}
            </Select>
          </Field>
          <Field label="CSV file" htmlFor="imp-file" hint={<>UTF-8 CSV with a header row. <a className="font-medium text-[var(--primary)] hover:underline" href={`${API_BASE}/imports/templates/${kind}`} download><Download className="inline size-3" aria-hidden /> Download the {KIND_LABEL[kind].toLowerCase()} template</a></>}>
            <input id="imp-file" ref={fileRef} type="file" accept=".csv,text/csv"
              className="block w-full text-sm text-[var(--text-muted)] file:mr-3 file:rounded-[var(--radius-sm)] file:border file:border-[var(--border)] file:bg-[var(--bg-card-subtle)] file:px-3 file:py-2 file:text-sm file:font-medium file:text-[var(--text-main)]"
              onChange={(e) => { setFile(e.target.files?.[0] ?? null); upload.reset(); }} />
          </Field>
          <Button type="submit" disabled={!file} loading={upload.isPending} icon={<FileUp className="size-4" aria-hidden />}>Upload &amp; preview</Button>
        </form>
        <p className="text-xs text-[var(--text-faint)]">Columns: <code>{CSV_COLUMNS[kind].join(', ')}</code></p>
        {missing ? (
          <Alert tone="danger" title="Missing required columns">The file is missing: <code>{missing.join(', ')}</code>. Start from the template to get the header row right.</Alert>
        ) : <ServerError error={upload.error} title="Could not read the file" />}

        {done && (
          <Alert tone="success" title="Import applied">
            {done.filename}: {String(done.result?.applied ?? 0)} row(s) applied{Number(done.result?.skipped_invalid ?? 0) ? `, ${String(done.result?.skipped_invalid)} invalid row(s) skipped` : ''}.
          </Alert>
        )}

        {batch && (
          <section aria-labelledby="preview-title" className="space-y-4 rounded-[var(--radius-md)] border border-[var(--border)] p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 id="preview-title" className="font-semibold">Preview: {batch.filename}</h3>
                <p className="text-sm text-[var(--text-muted)]">
                  {KIND_LABEL[batch.kind]} · {batch.row_count} row(s) · <span className="text-[var(--stable-ink)]">{batch.row_count - batch.error_count} valid</span>
                  {batch.error_count > 0 && <> · <span className="font-medium text-[var(--critical-ink)]">{batch.error_count} with errors</span></>}
                </p>
              </div>
              {batch.status === 'PREVIEWED' ? (
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => discard.mutate()} loading={discard.isPending}>Discard</Button>
                  <Button disabled={batch.row_count - batch.error_count === 0} loading={commit.isPending && !confirmSkip}
                    onClick={() => (batch.error_count > 0 ? setConfirmSkip(true) : commit.mutate(false))}>
                    Apply {batch.row_count - batch.error_count} row(s)
                  </Button>
                </div>
              ) : <ImportStatus s={batch.status} />}
            </div>
            <ServerError error={commit.error ?? discard.error} title="Import not applied" />

            {batch.errors.length > 0 && (
              <div>
                <h4 className="mb-1 text-sm font-semibold text-[var(--critical-ink)]">Rows with errors</h4>
                <ul className="max-h-48 space-y-1 overflow-y-auto rounded-[var(--radius-sm)] bg-[var(--critical-soft)] p-3 text-sm text-[var(--critical-ink)]">
                  {batch.errors.map((e) => <li key={e.line}><span className="font-mono font-semibold">Line {e.line}:</span> {e.errors.join('; ')}</li>)}
                </ul>
              </div>
            )}
            {batch.rows && batch.rows.length > 0 && (
              <div>
                <h4 className="mb-1 text-sm font-semibold">Valid rows{batch.rows.length >= 200 ? ' (first 200)' : ''}</h4>
                <Table className="max-h-80 overflow-y-auto rounded-[var(--radius-sm)] border border-[var(--border)]">
                  <thead><tr><th scope="col">Line</th>{cols.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
                  <tbody>
                    {batch.rows.map((r) => (
                      <tr key={r.line}><td className="font-mono text-xs">{r.line}</td>{cols.map((c) => <td key={c} className="whitespace-nowrap text-xs">{cell(r[c])}</td>)}</tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            )}
          </section>
        )}

        <div>
          <h3 className="mb-2 text-sm font-semibold">Recent imports</h3>
          {recent.isLoading ? <Spinner /> : recent.error ? <ErrorState error={recent.error} onRetry={() => recent.refetch()} />
            : !recent.data?.length ? <p className="text-sm text-[var(--text-muted)]">No imports yet.</p> : (
              <Table className="rounded-[var(--radius-sm)] border border-[var(--border)]">
                <thead><tr><th scope="col">File</th><th scope="col">Type</th><th scope="col">Rows</th><th scope="col">Status</th><th scope="col">Uploaded</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {recent.data.slice(0, 10).map((b) => (
                    <tr key={b.id}>
                      <td className="max-w-[14rem] truncate font-medium" title={b.filename}>{b.filename}</td>
                      <td>{KIND_LABEL[b.kind]}</td>
                      <td className="tabular-nums">{b.row_count}{b.error_count ? <span className="text-[var(--critical-ink)]"> ({b.error_count} invalid)</span> : ''}</td>
                      <td>
                        <ImportStatus s={b.status} />
                        {b.status === 'COMMITTED' && b.result && <span className="block text-xs text-[var(--text-faint)]">{String(b.result.applied ?? 0)} applied</span>}
                        {b.status === 'FAILED' && b.result && typeof b.result.error === 'object' && b.result.error !== null && (
                          <span className="block max-w-xs text-xs text-[var(--critical-ink)]">{String((b.result.error as { message?: string }).message ?? '')}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-xs text-[var(--text-faint)]">{timeAgo(b.created_at)}</td>
                      <td className="text-right">
                        {b.status === 'PREVIEWED' && (
                          <Button size="sm" variant="ghost" loading={open.isPending && open.variables === b.id} onClick={() => open.mutate(b.id)}>Review</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
        </div>
      </div>

      <ConfirmDialog open={confirmSkip} onClose={() => setConfirmSkip(false)} tone="primary" title="Skip invalid rows?"
        confirmLabel={`Apply ${batch ? batch.row_count - batch.error_count : 0} valid row(s)`} loading={commit.isPending} error={null}
        onConfirm={() => commit.mutate(true)}>
        <p>{batch?.error_count} row(s) have errors and will <strong>not</strong> be imported. The valid rows are applied together; if any of them fails, nothing is changed.</p>
        <p>To import everything, fix the file and upload it again instead.</p>
      </ConfirmDialog>
    </Card>
  );
}

// ---------------------------------------------------------------- quick start
function QuickStart() {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const now = new Date();
  const example = {
    events: [{
      event_id: 'hmis-ward-icu-000123',
      resource_type: 'ICU_BED',
      total_capacity: 20,
      occupied: 14,
      reserved: 1,
      out_of_service: 2,
      source: 'HOSPITAL_HMIS',
      updated_at: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      notes: null,
    }],
  };
  const json = JSON.stringify(example, null, 2);
  const curl = `curl -X POST ${origin}${API_BASE}/integrations/resource-events \\
  -H "X-Api-Key: $PRANA_API_KEY" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -H "Content-Type: application/json" \\
  -d @event.json`;
  return (
    <Card>
      <CardHeader title={<span className="inline-flex items-center gap-2"><Terminal className="size-4" aria-hidden />REST API quick start</span>}
        subtitle="Send canonical resource events from your HMIS. Batches of up to 500 events per request." />
      <div className="grid gap-5 p-5 lg:grid-cols-2">
        <div className="space-y-2">
          <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">event.json</h3><CopyButton value={json} /></div>
          <pre className="overflow-x-auto rounded-[var(--radius-sm)] bg-slate-900 p-3 text-xs leading-relaxed text-slate-100"><code>{json}</code></pre>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Request</h3><CopyButton value={curl} /></div>
          <pre className="overflow-x-auto rounded-[var(--radius-sm)] bg-slate-900 p-3 text-xs leading-relaxed text-slate-100"><code>{curl}</code></pre>
          <ul className="list-disc space-y-1 pl-4 text-sm text-[var(--text-muted)]">
            <li><code>event_id</code> must be unique per event from your system; repeats are recorded as duplicates, not applied twice.</li>
            <li>Send the same <code>Idempotency-Key</code> when retrying a failed request; it replays the original response.</li>
            <li><code>updated_at</code> needs a timezone offset. Older events than the current figure are kept as “outdated”.</li>
            <li>Do not send <code>available</code> unless it equals total − out of service − occupied − reserved. Prana AI derives it.</li>
            <li>Check a key with <code>GET {API_BASE}/integrations/me</code>. Results appear under Update history.</li>
          </ul>
        </div>
      </div>
    </Card>
  );
}

export default function Integrations() {
  const { hospital } = useHospital();
  useDocumentTitle('Integrations');
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hospital.name} title="Integrations"
        description="Connect hospital systems so availability stays current automatically, or upload a CSV when an integration is not available." />
      <ClientsCard hospitalId={hospital.id} />
      <ImportCard hospitalId={hospital.id} />
      <QuickStart />
    </div>
  );
}
