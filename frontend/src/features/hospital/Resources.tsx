import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Activity, Cpu, Info, Plus, RotateCcw, Save, Settings2 } from 'lucide-react';
import { ApiError, del, put } from '@/lib/api';
import { useDocumentTitle, useLiveInvalidation } from '@/lib/hooks';
import type { ResourceState } from '@/lib/types';
import {
  Alert, Badge, Button, Card, CardHeader, Dialog, EmptyState, ErrorState, Field, Freshness, Input, PageHeader, Select,
  Spinner, StatusChip, Table, sourceLabel,
} from '@/components/ui';
import { useHospital } from './context';
import { hk, k, useNames, useResources } from './_parts/api';
import { ConfirmDialog, CriticalTag, ServerError, errorMessage } from './_parts/ui';

type Category = 'BED' | 'EQUIPMENT';
type CountKey = 'total_capacity' | 'out_of_service' | 'occupied' | 'reserved';
type Draft = Record<CountKey, string>;

const COUNT_FIELDS: { key: CountKey; label: string; short: string }[] = [
  { key: 'total_capacity', label: 'Total', short: 'Total' },
  { key: 'out_of_service', label: 'Out of service', short: 'Out of svc' },
  { key: 'occupied', label: 'Occupied', short: 'Occupied' },
  { key: 'reserved', label: 'Reserved', short: 'Reserved' },
];

function toDraft(r: Pick<ResourceState, CountKey>): Draft {
  return {
    total_capacity: String(r.total_capacity), out_of_service: String(r.out_of_service),
    occupied: String(r.occupied), reserved: String(r.reserved),
  };
}

interface Derived {
  values: Record<CountKey, number> | null;
  fieldErrors: Partial<Record<CountKey, string>>;
  formError: string | null;
  operational: number | null;
  available: number | null;
}

/** Client-side preview of the server's derivation. The server recomputes and is authoritative. */
function derive(d: Draft): Derived {
  const fieldErrors: Partial<Record<CountKey, string>> = {};
  const values = {} as Record<CountKey, number>;
  for (const { key, label } of COUNT_FIELDS) {
    const raw = d[key].trim();
    if (raw === '') { fieldErrors[key] = `${label} is required`; continue; }
    if (!/^\d+$/.test(raw)) { fieldErrors[key] = `${label} must be a whole number`; continue; }
    const n = Number(raw);
    if (n > 100_000) { fieldErrors[key] = `${label} is unrealistically large`; continue; }
    values[key] = n;
  }
  if (Object.keys(fieldErrors).length) return { values: null, fieldErrors, formError: null, operational: null, available: null };
  const used = values.occupied + values.reserved + values.out_of_service;
  const formError = used > values.total_capacity
    ? `Occupied + reserved + out of service (${used}) is more than the total (${values.total_capacity}).`
    : null;
  const operational = values.total_capacity - values.out_of_service;
  return { values, fieldErrors, formError, operational, available: operational - values.occupied - values.reserved };
}

function isDirty(d: Draft, r: ResourceState) {
  return COUNT_FIELDS.some(({ key }) => d[key].trim() !== String(r[key]));
}

interface PutResult { result: 'APPLIED' | 'DUPLICATE' | 'OUTDATED'; event_id: string; resource: ResourceState }

function useSaveResource(hospitalId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { code: string; counts: Record<CountKey, number>; notes: string | null; version?: number }) =>
      put<PutResult>(`/hospitals/${hospitalId}/resources/${v.code}`, {
        ...v.counts, notes: v.notes, expected_version: v.version && v.version >= 1 ? v.version : undefined,
      }),
    onSuccess: (res) => {
      qc.setQueryData<ResourceState[]>(hk.resources(hospitalId), (old) => {
        if (!old) return old;
        const exists = old.some((r) => r.resource_code === res.resource.resource_code);
        return exists
          ? old.map((r) => (r.resource_code === res.resource.resource_code ? { ...r, ...res.resource, name: r.name, category: r.category } : r))
          : old;
      });
      qc.invalidateQueries({ queryKey: hk.resources(hospitalId) });
      qc.invalidateQueries({ queryKey: hk.events(hospitalId) });
      qc.invalidateQueries({ queryKey: hk.analytics(hospitalId) });
    },
  });
}

// ---------------------------------------------------------------- row
function ResourceRow({ item, hospitalId, isAdmin, onSettings, critical }: {
  item: ResourceState; hospitalId: string; isAdmin: boolean; critical: boolean; onSettings: () => void;
}) {
  const qc = useQueryClient();
  const save = useSaveResource(hospitalId);
  const [draft, setDraft] = useState<Draft>(() => toDraft(item));
  const [baseVersion, setBaseVersion] = useState(item.version);
  const [status, setStatus] = useState<{ tone: 'ok' | 'error' | 'conflict' | 'info'; text: string } | null>(null);
  const dirty = isDirty(draft, item);
  const d = derive(draft);
  const invalid = !d.values || !!d.formError;
  const changedRemotely = item.version !== baseVersion;

  // Take the server's latest values when nothing is being edited (live updates, post-save refetch).
  useEffect(() => {
    if (!dirty || status?.tone === 'conflict') {
      setDraft(toDraft(item));
      setBaseVersion(item.version);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.version, item.total_capacity, item.occupied, item.reserved, item.out_of_service]);

  const onSave = () => {
    if (!d.values || d.formError) return;
    setStatus({ tone: 'info', text: 'Saving…' });
    save.mutate({ code: item.resource_code, counts: d.values, notes: item.notes ?? null, version: baseVersion }, {
      onSuccess: (res) => {
        setBaseVersion(res.resource.version);
        setDraft(toDraft(res.resource));
        setStatus(res.result === 'APPLIED'
          ? { tone: 'ok', text: `Saved. ${res.resource.available} reported available.` }
          : { tone: 'info', text: res.result === 'OUTDATED' ? 'A newer update already exists; kept the newer figures.' : 'No change: duplicate update.' });
      },
      onError: (e) => {
        if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
          setStatus({ tone: 'conflict', text: 'Changed by someone else. The latest figures have been loaded; check them and save again if needed.' });
          qc.invalidateQueries({ queryKey: hk.resources(hospitalId) });
        } else {
          setStatus({ tone: 'error', text: errorMessage(e) });
        }
      },
    });
  };

  useEffect(() => {
    if (status?.tone !== 'ok') return;
    const t = setTimeout(() => setStatus(null), 6000);
    return () => clearTimeout(t);
  }, [status]);

  const id = (f: string) => `${item.resource_code}-${f}`;
  const msgId = id('msg');

  return (
    <tr className={dirty ? 'bg-[color-mix(in_srgb,var(--primary)_4%,transparent)]' : undefined}>
      <td className="align-top">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-[var(--text-main)]">{item.name}</span>
          {critical && <CriticalTag />}
        </div>
        <div className="mt-1 space-y-1">
          <StatusChip status={item.status} available={item.available} />
          <div><Freshness at={item.reported_at ?? item.received_at} source={item.source} thresholdMinutes={item.freshness_threshold_minutes} /></div>
          <p className="text-xs text-[var(--text-faint)]">
            Stale after {item.freshness_threshold_minutes} min{item.notes ? ` · ${item.notes}` : ''}
          </p>
        </div>
      </td>
      {COUNT_FIELDS.map(({ key, label }) => (
        <td key={key} className="align-top">
          <label htmlFor={id(key)} className="sr-only">{label} for {item.name}</label>
          <Input id={id(key)} inputMode="numeric" pattern="[0-9]*" className="w-20 tabular-nums" value={draft[key]}
            aria-invalid={!!d.fieldErrors[key] || (key === 'total_capacity' && !!d.formError)} aria-describedby={msgId}
            onChange={(e) => { setDraft((p) => ({ ...p, [key]: e.target.value })); setStatus(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && dirty && !invalid) onSave(); }} />
        </td>
      ))}
      <td className="align-top tabular-nums text-[var(--text-muted)]">
        <span className="inline-block pt-2.5">{d.operational ?? '—'}</span>
      </td>
      <td className="align-top tabular-nums">
        <span className={`inline-block pt-2.5 font-semibold ${d.available !== null && d.available <= 0 ? 'text-[var(--critical-ink)]' : 'text-[var(--text-main)]'}`}>
          {d.available ?? '—'}
        </span>
      </td>
      <td className="align-top">
        <div className="flex flex-col items-start gap-1.5">
          <div className="flex gap-1.5">
            <Button size="sm" onClick={onSave} disabled={!dirty || invalid} loading={save.isPending}
              icon={<Save className="size-3.5" aria-hidden />} aria-describedby={msgId}>Save</Button>
            {dirty && (
              <Button size="sm" variant="ghost" aria-label={`Undo changes to ${item.name}`} title="Undo changes"
                onClick={() => { setDraft(toDraft(item)); setBaseVersion(item.version); setStatus(null); }}>
                <RotateCcw className="size-3.5" aria-hidden />
              </Button>
            )}
            {isAdmin && (
              <Button size="sm" variant="ghost" onClick={onSettings} aria-label={`Settings for ${item.name}`} title="Freshness & tracking">
                <Settings2 className="size-3.5" aria-hidden />
              </Button>
            )}
          </div>
          <div id={msgId} aria-live="polite" className="max-w-[16rem] text-xs">
            {Object.values(d.fieldErrors).slice(0, 1).map((m) => <p key={m} className="text-[var(--critical-ink)]">{m}</p>)}
            {d.formError && <p className="text-[var(--critical-ink)]">{d.formError}</p>}
            {!d.formError && !Object.keys(d.fieldErrors).length && dirty && changedRemotely && status?.tone !== 'conflict' && (
              <p className="text-[var(--urgent-ink)]">Updated by someone else since you started editing. Saving will be refused; undo to load the latest figures.</p>
            )}
            {status && (
              <p className={status.tone === 'ok' ? 'text-[var(--stable-ink)]' : status.tone === 'info' ? 'text-[var(--text-muted)]' : status.tone === 'conflict' ? 'text-[var(--urgent-ink)]' : 'text-[var(--critical-ink)]'}>
                {status.text}
              </p>
            )}
          </div>
        </div>
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------- add dialog
function AddResourceDialog({ open, onClose, hospitalId, category, options }: {
  open: boolean; onClose: () => void; hospitalId: string; category: Category;
  options: { code: string; name: string; is_critical: boolean }[];
}) {
  const save = useSaveResource(hospitalId);
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [draft, setDraft] = useState<Draft>({ total_capacity: '', out_of_service: '0', occupied: '0', reserved: '0' });
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (open) {
      setCode(options[0]?.code ?? '');
      setDraft({ total_capacity: '', out_of_service: '0', occupied: '0', reserved: '0' });
      setTouched(false);
      save.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const d = derive(draft);
  const noun = category === 'BED' ? 'bed type' : 'equipment type';
  const submit = () => {
    setTouched(true);
    if (!code || !d.values || d.formError) return;
    save.mutate({ code, counts: d.values, notes: null }, {
      onSuccess: () => { qc.invalidateQueries({ queryKey: hk.resources(hospitalId) }); onClose(); },
    });
  };
  return (
    <Dialog open={open} onClose={onClose} title={`Track a new ${noun}`}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={submit} loading={save.isPending} disabled={!options.length}>Start tracking</Button>
      </>}>
      {options.length === 0 ? (
        <p className="text-sm text-[var(--text-muted)]">Every {noun} in the Prana AI catalogue is already tracked for this hospital.</p>
      ) : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
          <Field label="Resource type" htmlFor="add-code" required>
            <Select id="add-code" value={code} onChange={(e) => setCode(e.target.value)}>
              {options.map((o) => <option key={o.code} value={o.code}>{o.name}{o.is_critical ? ' (critical)' : ''}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            {COUNT_FIELDS.map(({ key, label }) => (
              <Field key={key} label={label} htmlFor={`add-${key}`} required error={touched ? d.fieldErrors[key] : undefined}>
                <Input id={`add-${key}`} inputMode="numeric" value={draft[key]} aria-invalid={touched && !!d.fieldErrors[key]}
                  onChange={(e) => setDraft((p) => ({ ...p, [key]: e.target.value }))} />
              </Field>
            ))}
          </div>
          <div aria-live="polite" className="rounded-[var(--radius-sm)] bg-[var(--bg-card-subtle)] p-3 text-sm">
            {d.formError ? <p className="text-[var(--critical-ink)]">{d.formError}</p> : (
              <p className="text-[var(--text-muted)]">
                Operational <span className="font-semibold tabular-nums text-[var(--text-main)]">{d.operational ?? '—'}</span> ·
                Available <span className="font-semibold tabular-nums text-[var(--text-main)]">{d.available ?? '—'}</span>
                <span className="block text-xs">Calculated for you. The server recalculates and records the final figure.</span>
              </p>
            )}
          </div>
          <ServerError error={save.error} />
        </form>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- settings dialog (admin)
function SettingsDialog({ item, onClose, hospitalId, defaultMinutes }: {
  item: ResourceState | null; onClose: () => void; hospitalId: string; defaultMinutes?: number;
}) {
  const qc = useQueryClient();
  const [minutes, setMinutes] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  useEffect(() => {
    if (item) { setMinutes(String(item.freshness_threshold_minutes)); setConfirmRemove(false); }
  }, [item]);
  const fresh = useMutation({
    mutationFn: (v: number | null) => put<{ max_age_minutes: number }>(`/hospitals/${hospitalId}/freshness/${item!.resource_code}`, { max_age_minutes: v }),
    onSuccess: (res) => { setMinutes(String(res.max_age_minutes)); qc.invalidateQueries({ queryKey: hk.resources(hospitalId) }); },
  });
  const remove = useMutation({
    mutationFn: () => del(`/hospitals/${hospitalId}/resources/${item!.resource_code}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: hk.all(hospitalId) }); onClose(); },
  });
  const n = Number(minutes);
  const valid = /^\d+$/.test(minutes.trim()) && n >= 1 && n <= 10080;
  return (
    <>
      <Dialog open={!!item && !confirmRemove} onClose={onClose} title={item ? `${item.name} settings` : 'Settings'}>
        {item && (
          <div className="space-y-6">
            <form className="space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); if (valid) fresh.mutate(n); }}>
              <h3 className="text-sm font-semibold">Freshness threshold</h3>
              <p className="text-sm text-[var(--text-muted)]">
                Figures older than this are shown to patients and authorities as “out of date”.
                {defaultMinutes !== undefined && <> The catalogue default is <strong>{defaultMinutes} minutes</strong>.</>}
              </p>
              <Field label="Mark stale after (minutes)" htmlFor="fresh-min" hint="Between 1 and 10080 (7 days)."
                error={minutes && !valid ? 'Enter a whole number from 1 to 10080' : undefined}>
                <Input id="fresh-min" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} aria-invalid={!!minutes && !valid} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={!valid} loading={fresh.isPending && fresh.variables !== null}>Save threshold</Button>
                <Button type="button" size="sm" variant="secondary" loading={fresh.isPending && fresh.variables === null}
                  onClick={() => fresh.mutate(null)}>Reset to default</Button>
              </div>
              <p aria-live="polite" className="text-xs text-[var(--stable-ink)]">{fresh.isSuccess ? `Saved. Now ${fresh.data.max_age_minutes} minutes.` : ''}</p>
              <ServerError error={fresh.error} />
            </form>
            <div className="space-y-2 border-t border-[var(--border)] pt-4">
              <h3 className="text-sm font-semibold">Stop tracking</h3>
              <p className="text-sm text-[var(--text-muted)]">Removes {item.name} from this hospital’s inventory. Patients will no longer see it. Update history is kept.</p>
              <Button size="sm" variant="danger" onClick={() => setConfirmRemove(true)}>Stop tracking {item.name}</Button>
            </div>
          </div>
        )}
      </Dialog>
      <ConfirmDialog open={!!item && confirmRemove} onClose={() => setConfirmRemove(false)} title={`Stop tracking ${item?.name ?? ''}?`}
        confirmLabel="Stop tracking" loading={remove.isPending} error={remove.error} onConfirm={() => remove.mutate()}>
        <p>The current figures for {item?.name} will be removed and patients will no longer see this resource at your hospital. You can start tracking it again later.</p>
      </ConfirmDialog>
    </>
  );
}

// ---------------------------------------------------------------- page
export default function Resources() {
  const { pathname } = useLocation();
  const category: Category = pathname.replace(/\/$/, '').endsWith('/equipment') ? 'EQUIPMENT' : 'BED';
  return <ResourcesPage key={category} category={category} />;
}

function ResourcesPage({ category }: { category: Category }) {
  const { hospital, isAdmin } = useHospital();
  const names = useNames();
  const q = useResources(hospital.id);
  const [adding, setAdding] = useState(false);
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const isBed = category === 'BED';
  useDocumentTitle(isBed ? 'Beds' : 'Equipment');
  useLiveInvalidation(['resource.updated'], [k(hk.resources(hospital.id))]);

  const rows = useMemo(() => (q.data ?? []).filter((r) => (r.category ?? names.resourceType(r.resource_code)?.category) === category), [q.data, category, names]);
  const untracked = useMemo(() => {
    const tracked = new Set((q.data ?? []).map((r) => r.resource_code));
    return (names.catalogue?.resource_types ?? []).filter((t) => t.category === category && !tracked.has(t.code));
  }, [q.data, names.catalogue, category]);
  const settingsItem = rows.find((r) => r.resource_code === settingsFor) ?? null;
  const stale = rows.filter((r) => r.status === 'STALE' || r.status === 'UNKNOWN').length;
  const totals = rows.reduce((a, r) => ({ available: a.available + (r.status === 'STALE' || r.status === 'UNKNOWN' ? 0 : r.available), operational: a.operational + r.operational_capacity }), { available: 0, operational: 0 });

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hospital.name} title={isBed ? 'Beds' : 'Equipment'}
        description={isBed
          ? 'Report bed counts as they change. Patients and district authorities see what you report, labelled with when and how it was updated.'
          : 'Report equipment counts and status. Critical equipment such as ventilators and CT scanners helps route emergencies correctly.'}
        actions={<Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setAdding(true)} disabled={!names.catalogue}>
          Track {isBed ? 'bed type' : 'equipment'}
        </Button>} />

      <Alert tone="info" title="How counts work">
        Enter <strong>total</strong>, <strong>out of service</strong>, <strong>occupied</strong> and <strong>reserved</strong>.
        Operational = total − out of service; available = operational − occupied − reserved. Available is always calculated, never typed,
        and the server is the final authority. Reporting availability does not book anything for a patient.
      </Alert>

      {q.isLoading ? <Spinner label={`Loading ${isBed ? 'beds' : 'equipment'}`} />
        : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
          : (
            <Card>
              <CardHeader
                title={<span className="inline-flex items-center gap-2">{isBed ? <Activity className="size-4" aria-hidden /> : <Cpu className="size-4" aria-hidden />}{rows.length} tracked {isBed ? 'bed types' : 'equipment types'}</span>}
                subtitle={rows.length ? `${totals.available} reported available of ${totals.operational} operational (current figures only)` : undefined}
                actions={stale > 0 ? <Badge tone="warning">{stale} out of date</Badge> : rows.length ? <Badge tone="success">All up to date</Badge> : undefined} />
              {rows.length === 0 ? (
                <EmptyState title={`No ${isBed ? 'bed types' : 'equipment'} tracked yet`}
                  action={<Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setAdding(true)}>Track {isBed ? 'a bed type' : 'equipment'}</Button>}>
                  Choose a resource type from the catalogue and enter its current counts to start reporting.
                </EmptyState>
              ) : (
                <Table className="[&_table]:min-w-[980px]">
                  <thead>
                    <tr>
                      <th scope="col">Resource &amp; status</th>
                      {COUNT_FIELDS.map((f) => <th key={f.key} scope="col">{f.short}</th>)}
                      <th scope="col"><span title="Total minus out of service">Operational</span></th>
                      <th scope="col"><span title="Operational minus occupied minus reserved">Available</span></th>
                      <th scope="col"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <ResourceRow key={r.resource_code} item={r} hospitalId={hospital.id} isAdmin={isAdmin}
                        critical={!!names.resourceType(r.resource_code)?.is_critical} onSettings={() => setSettingsFor(r.resource_code)} />
                    ))}
                  </tbody>
                </Table>
              )}
              {rows.length > 0 && (
                <p className="flex items-start gap-1.5 border-t border-[var(--border)] px-5 py-3 text-xs text-[var(--text-faint)]">
                  <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  Operational and available update as you type (a preview). Press Save or Enter to submit one row. Updates from your hospital
                  systems ({sourceLabel('API')}, {sourceLabel('CSV')}) appear here automatically.
                </p>
              )}
            </Card>
          )}

      <AddResourceDialog open={adding} onClose={() => setAdding(false)} hospitalId={hospital.id} category={category}
        options={untracked.map((t) => ({ code: t.code, name: t.name, is_critical: t.is_critical }))} />
      {isAdmin && (
        <SettingsDialog item={settingsItem} onClose={() => setSettingsFor(null)} hospitalId={hospital.id}
          defaultMinutes={settingsItem ? names.resourceType(settingsItem.resource_code)?.default_freshness_minutes : undefined} />
      )}
    </div>
  );
}
