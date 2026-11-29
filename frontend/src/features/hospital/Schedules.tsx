import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck2, CalendarClock, CalendarX2, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import clsx from 'clsx';
import { ApiError, get, post, qs } from '@/lib/api';
import { localInputToIso, time } from '@/lib/format';
import { useDocumentTitle, useLiveInvalidation } from '@/lib/hooks';
import type { DoctorRow, Shift } from '@/lib/types';
import {
  Alert, Badge, Button, Card, CardHeader, Checkbox, Dialog, EmptyState, ErrorState, Field, Input, PageHeader, Select,
  Spinner, Tabs, Textarea,
} from '@/components/ui';
import { useHospital } from './context';
import { SHIFT_KINDS, hk, k, useDepartments, useDoctors } from './_parts/api';
import { ServerError, ShiftStatusBadge, applyServerErrors, errorMessage, useNow } from './_parts/ui';

const DAY = 86_400_000;
const KIND_LABEL = Object.fromEntries(SHIFT_KINDS.map((s) => [s.value, s.label])) as Record<Shift['kind'], string>;

function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function parseYmd(s: string) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
function addDays(d: Date, n: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
const dayLabel = (d: Date) => d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const sameDay = (a: Date, b: Date) => ymd(a) === ymd(b);

function KindBadge({ kind }: { kind: Shift['kind'] }) {
  const tone = kind === 'ON_DUTY' || kind === 'EMERGENCY_COVER' ? 'primary' : kind === 'ON_CALL' ? 'info' : 'warning';
  return <Badge tone={tone}>{KIND_LABEL[kind]}</Badge>;
}

// ---------------------------------------------------------------- create dialog
const shiftSchema = z.object({
  doctor_id: z.string().min(1, 'Choose a doctor'),
  kind: z.enum(['ON_DUTY', 'ON_CALL', 'EMERGENCY_COVER', 'LEAVE', 'UNAVAILABLE']),
  starts_at: z.string().min(1, 'Enter a start time'),
  ends_at: z.string().min(1, 'Enter an end time'),
  department_id: z.string(),
  notes: z.string().max(500),
}).superRefine((v, ctx) => {
  if (!v.starts_at || !v.ends_at) return;
  const s = new Date(v.starts_at).getTime();
  const e = new Date(v.ends_at).getTime();
  if (Number.isNaN(s) || Number.isNaN(e)) return;
  if (e <= s) ctx.addIssue({ code: 'custom', path: ['ends_at'], message: 'The shift must end after it starts' });
  else if (e - s > 7 * DAY) ctx.addIssue({ code: 'custom', path: ['ends_at'], message: 'A shift may not be longer than 7 days' });
});
type ShiftForm = z.infer<typeof shiftSchema>;

function CreateShiftDialog({ open, onClose, hospitalId, doctors, defaultDay, shifts }: {
  open: boolean; onClose: () => void; hospitalId: string; doctors: DoctorRow[]; defaultDay: Date; shifts: Shift[];
}) {
  const qc = useQueryClient();
  const departments = useDepartments(hospitalId);
  const { register, handleSubmit, reset, setError, formState: { errors } } = useForm<ShiftForm>({ resolver: zodResolver(shiftSchema) });
  const save = useMutation({
    mutationFn: (v: ShiftForm) => post<Shift>(`/hospitals/${hospitalId}/shifts`, {
      doctor_id: v.doctor_id, kind: v.kind, starts_at: localInputToIso(v.starts_at), ends_at: localInputToIso(v.ends_at),
      department_id: v.department_id || null, notes: v.notes.trim() || null,
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hk.shifts(hospitalId) });
      qc.invalidateQueries({ queryKey: hk.doctors(hospitalId) });
      onClose();
    },
    onError: (e) => {
      if (e instanceof ApiError && (e.code === 'SHIFT_WINDOW_INVALID' || e.code === 'SHIFT_TOO_LONG')) setError('ends_at', { type: 'server', message: e.message });
      else applyServerErrors(e, setError, ['doctor_id', 'kind', 'starts_at', 'ends_at', 'department_id', 'notes']);
    },
  });
  useEffect(() => {
    if (!open) return;
    save.reset();
    const d = ymd(defaultDay);
    reset({ doctor_id: '', kind: 'ON_DUTY', starts_at: `${d}T08:00`, ends_at: `${d}T16:00`, department_id: '', notes: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const overlap = save.error instanceof ApiError && save.error.code === 'SHIFT_OVERLAP' ? save.error : null;
  const clash = overlap ? shifts.find((s) => s.id === String(overlap.details?.shift_id ?? '')) : undefined;

  return (
    <Dialog open={open} onClose={onClose} title="Add a duty shift"
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="shift-form" loading={save.isPending}>Add shift</Button>
      </>}>
      <form id="shift-form" className="space-y-4" noValidate onSubmit={handleSubmit((v) => save.mutate(v))}>
        <Field label="Doctor" htmlFor="sh-doc" required error={errors.doctor_id?.message}>
          <Select id="sh-doc" aria-invalid={!!errors.doctor_id} {...register('doctor_id')}>
            <option value="">Choose a doctor…</option>
            {doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
          </Select>
        </Field>
        <Field label="Type of shift" htmlFor="sh-kind" required error={errors.kind?.message}
          hint="On duty, on call and emergency cover count as available. Leave and unavailable mark the doctor as away.">
          <Select id="sh-kind" {...register('kind')}>
            {SHIFT_KINDS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Starts" htmlFor="sh-start" required error={errors.starts_at?.message}>
            <Input id="sh-start" type="datetime-local" aria-invalid={!!errors.starts_at} {...register('starts_at')} />
          </Field>
          <Field label="Ends" htmlFor="sh-end" required error={errors.ends_at?.message}>
            <Input id="sh-end" type="datetime-local" aria-invalid={!!errors.ends_at} {...register('ends_at')} />
          </Field>
        </div>
        <p className="text-xs text-[var(--text-faint)]">Times are in your device’s time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}) and sent with the offset.</p>
        <Field label="Department" htmlFor="sh-dept" hint="Defaults to the doctor’s department.">
          <Select id="sh-dept" {...register('department_id')}>
            <option value="">Doctor’s department</option>
            {departments.data?.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </Field>
        <Field label="Notes" htmlFor="sh-notes" error={errors.notes?.message}>
          <Textarea id="sh-notes" className="min-h-16" maxLength={500} {...register('notes')} />
        </Field>
        {overlap ? (
          <Alert tone="danger" title="Overlapping shift">
            {overlap.message}.{clash && <> It runs {dayLabel(new Date(clash.starts_at))} {time(clash.starts_at)} – {dayLabel(new Date(clash.ends_at))} {time(clash.ends_at)} ({KIND_LABEL[clash.kind]}, {clash.status.toLowerCase()}).</>}
            {' '}Change the times or cancel the existing shift first.
          </Alert>
        ) : <ServerError error={save.error} />}
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- cancel dialog
function CancelShiftDialog({ shift, doctorName, onClose, hospitalId }: { shift: Shift | null; doctorName: string; onClose: () => void; hospitalId: string }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  useEffect(() => { if (shift) { setReason(''); cancel.reset(); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [shift]);
  const cancel = useMutation({
    mutationFn: () => post<Shift>(`/hospitals/${hospitalId}/shifts/${shift!.id}/cancel`, { reason: reason.trim() || null }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hk.shifts(hospitalId) });
      qc.invalidateQueries({ queryKey: hk.doctors(hospitalId) });
      onClose();
    },
  });
  return (
    <Dialog open={!!shift} onClose={onClose} title="Cancel shift"
      footer={<>
        <Button variant="secondary" onClick={onClose}>Keep shift</Button>
        <Button variant="danger" onClick={() => cancel.mutate()} loading={cancel.isPending}>Cancel shift</Button>
      </>}>
      {shift && (
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-muted)]">
            {doctorName} · {KIND_LABEL[shift.kind]} · {dayLabel(new Date(shift.starts_at))} {time(shift.starts_at)} – {time(shift.ends_at)}.
            Patients will no longer see this doctor as available for this period.
          </p>
          <Field label="Reason" htmlFor="cancel-reason" hint="Recorded in the audit log and shown on the shift.">
            <Textarea id="cancel-reason" className="min-h-16" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <ServerError error={cancel.error} title="Could not cancel" />
        </div>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- shift card
function ShiftItem({ s, doctorName, showDoctor, canConfirm, canCancel, onConfirm, onCancel, confirming, error, now }: {
  s: Shift; doctorName: string; showDoctor: boolean; canConfirm: boolean; canCancel: boolean; now: number;
  onConfirm: () => void; onCancel: () => void; confirming: boolean; error?: string;
}) {
  const start = new Date(s.starts_at);
  const end = new Date(s.ends_at);
  const live = start.getTime() <= now && end.getTime() > now && s.status !== 'CANCELLED';
  const ended = end.getTime() <= now;
  return (
    <div className={clsx('rounded-[var(--radius-sm)] border p-2.5 text-sm',
      s.status === 'CANCELLED' ? 'border-dashed border-[var(--border)] opacity-70' : 'border-[var(--border)] bg-[var(--bg-card)]',
      live && 'ring-2 ring-[color-mix(in_srgb,var(--primary)_35%,transparent)]')}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className={clsx('font-medium tabular-nums', s.status === 'CANCELLED' && 'line-through')}>
          {time(s.starts_at)} – {time(s.ends_at)}{!sameDay(start, end) && <span className="text-xs font-normal text-[var(--text-faint)]"> (+{Math.round((parseYmd(ymd(end)).getTime() - parseYmd(ymd(start)).getTime()) / DAY)}d)</span>}
        </span>
        {live && <Badge tone="primary">Now</Badge>}
      </div>
      {showDoctor && <p className="mt-0.5 font-medium text-[var(--text-main)]">{doctorName}</p>}
      <div className="mt-1.5 flex flex-wrap gap-1"><KindBadge kind={s.kind} /><ShiftStatusBadge status={s.status} /></div>
      {s.notes && <p className="mt-1 text-xs text-[var(--text-muted)]">{s.notes}</p>}
      {(canConfirm || canCancel) && !ended && s.status !== 'CANCELLED' && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {canConfirm && s.status === 'SCHEDULED' && (
            <Button size="sm" onClick={onConfirm} loading={confirming} icon={<CalendarCheck2 className="size-3.5" aria-hidden />}
              aria-label={`Confirm ${doctorName} ${time(s.starts_at)} shift`}>Confirm</Button>
          )}
          {canCancel && (
            <Button size="sm" variant="ghost" onClick={onCancel} aria-label={`Cancel ${doctorName} ${time(s.starts_at)} shift`}>Cancel</Button>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-[var(--critical-ink)]">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- page
export default function Schedules() {
  const { hospital, isAdmin } = useHospital();
  useDocumentTitle('Duty schedules');
  const qc = useQueryClient();
  const now = useNow(60_000);
  const [startDay, setStartDay] = useState(() => ymd(new Date()));
  const [view, setView] = useState<'day' | 'doctor'>('day');
  const [showCancelled, setShowCancelled] = useState(false);
  const [creating, setCreating] = useState(false);
  const [cancelling, setCancelling] = useState<Shift | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  const start = parseYmd(startDay);
  const end = addDays(start, 7);
  const startIso = start.toISOString();
  const endIso = end.toISOString();
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));

  const doctors = useDoctors(hospital.id);
  const shifts = useQuery({
    queryKey: hk.shifts(hospital.id, startIso, endIso),
    queryFn: async () => (await get<{ items: Shift[] }>(`/hospitals/${hospital.id}/shifts${qs({ start: startIso, end: endIso })}`)).items,
  });
  useLiveInvalidation(['schedule.updated'], [k(hk.shifts(hospital.id)), k(hk.doctors(hospital.id))]);

  const confirm = useMutation({
    mutationFn: (id: string) => post<Shift>(`/hospitals/${hospital.id}/shifts/${id}/confirm`),
    onMutate: (id) => setRowErrors((p) => { const n = { ...p }; delete n[id]; return n; }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hk.shifts(hospital.id) });
      qc.invalidateQueries({ queryKey: hk.doctors(hospital.id) });
    },
    onError: (e, id) => setRowErrors((p) => ({ ...p, [id]: errorMessage(e) })),
  });

  const docName = useMemo(() => new Map((doctors.data ?? []).map((d) => [d.id, d.full_name])), [doctors.data]);
  const nameOf = (id: string) => docName.get(id) ?? 'Former doctor';
  const visible = useMemo(() => (shifts.data ?? []).filter((s) => showCancelled || s.status !== 'CANCELLED'), [shifts.data, showCancelled]);
  /** Shifts are placed on the day they start; ones that began before the window appear on its first day. */
  const dayIndex = (s: Shift) => Math.max(0, days.findIndex((d) => sameDay(d, new Date(s.starts_at))));
  const byDay = days.map((_, i) => visible.filter((s) => dayIndex(s) === i));
  const doctorIds = useMemo(() => {
    const ids = new Set((doctors.data ?? []).map((d) => d.id));
    visible.forEach((s) => ids.add(s.doctor_id));
    return [...ids].sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doctors.data, visible]);
  const unconfirmed = visible.filter((s) => s.status === 'SCHEDULED' && new Date(s.ends_at).getTime() > now).length;

  const item = (s: Shift, showDoctor: boolean) => (
    <ShiftItem key={s.id} s={s} doctorName={nameOf(s.doctor_id)} showDoctor={showDoctor} now={now}
      canConfirm canCancel={isAdmin} onConfirm={() => confirm.mutate(s.id)} onCancel={() => setCancelling(s)}
      confirming={confirm.isPending && confirm.variables === s.id} error={rowErrors[s.id]} />
  );

  const loading = shifts.isLoading || doctors.isLoading;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hospital.name} title="Duty schedules"
        description="Publish the duty roster and confirm shifts as they start. Patients see whether a doctor’s duty is scheduled or confirmed."
        actions={isAdmin && <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)} disabled={!doctors.data?.length}>Add shift</Button>} />

      <Card className="p-4">
        <h2 className="mb-2 text-sm font-semibold">What the statuses mean</h2>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div className="flex items-start gap-2">
            <dt><Badge tone="info" icon={<CalendarClock className="size-3.5" aria-hidden />}>Scheduled</Badge></dt>
            <dd className="text-[var(--text-muted)]">On the published roster. Patients are told the doctor is <em>scheduled</em>, not confirmed.</dd>
          </div>
          <div className="flex items-start gap-2">
            <dt><Badge tone="success" icon={<CalendarCheck2 className="size-3.5" aria-hidden />}>Confirmed</Badge></dt>
            <dd className="text-[var(--text-muted)]">A staff member confirmed the doctor is actually working this shift.</dd>
          </div>
          <div className="flex items-start gap-2">
            <dt><Badge tone="neutral" icon={<CalendarX2 className="size-3.5" aria-hidden />}>Cancelled</Badge></dt>
            <dd className="text-[var(--text-muted)]">Withdrawn. Not shown to patients.</dd>
          </div>
        </dl>
      </Card>

      <Card>
        <CardHeader
          title={`${dayLabel(start)} – ${dayLabel(addDays(start, 6))}`}
          subtitle={shifts.data ? `${visible.length} shift${visible.length === 1 ? '' : 's'}${unconfirmed ? ` · ${unconfirmed} awaiting confirmation` : ''}` : undefined}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                <Button size="sm" variant="secondary" aria-label="Previous week" onClick={() => setStartDay(ymd(addDays(start, -7)))}><ChevronLeft className="size-4" aria-hidden /></Button>
                <label htmlFor="week-start" className="sr-only">Week starting</label>
                <Input id="week-start" type="date" className="h-8 w-40" value={startDay} onChange={(e) => e.target.value && setStartDay(e.target.value)} />
                <Button size="sm" variant="secondary" aria-label="Next week" onClick={() => setStartDay(ymd(addDays(start, 7)))}><ChevronRight className="size-4" aria-hidden /></Button>
                <Button size="sm" variant="ghost" onClick={() => setStartDay(ymd(new Date()))}>Today</Button>
              </div>
              <Tabs value={view} onChange={setView} items={[{ value: 'day', label: 'By day' }, { value: 'doctor', label: 'By doctor' }]} />
              <Checkbox label="Show cancelled" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} />
            </div>
          } />
        {loading ? <Spinner label="Loading schedule" />
          : shifts.error ? <div className="p-5"><ErrorState error={shifts.error} onRetry={() => shifts.refetch()} /></div>
            : doctors.error ? <div className="p-5"><ErrorState error={doctors.error} onRetry={() => doctors.refetch()} /></div>
              : !doctors.data?.length && !visible.length ? (
                <EmptyState title="No doctors on the roster yet">Add doctors first, then publish their shifts here.</EmptyState>
              ) : view === 'day' ? (
                <div className="grid gap-px bg-[var(--border)] sm:grid-cols-2 lg:grid-cols-7">
                  {days.map((d, i) => {
                    const today = sameDay(d, new Date(now));
                    return (
                      <section key={ymd(d)} aria-label={dayLabel(d)} className="min-h-32 bg-[var(--bg-card)] p-2.5">
                        <h3 className={clsx('mb-2 text-xs font-semibold uppercase tracking-wide', today ? 'text-[var(--primary)]' : 'text-[var(--text-faint)]')}>
                          {dayLabel(d)}{today && ' · today'}
                        </h3>
                        <div className="space-y-2">
                          {byDay[i].length ? byDay[i].map((s) => item(s, true)) : <p className="text-xs text-[var(--text-faint)]">No shifts</p>}
                        </div>
                      </section>
                    );
                  })}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1100px] table-fixed border-collapse text-left text-sm">
                    <thead className="bg-[var(--bg-card-subtle)]">
                      <tr>
                        <th scope="col" className="w-44 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-faint)]">Doctor</th>
                        {days.map((d) => (
                          <th key={ymd(d)} scope="col" className={clsx('px-2 py-2 text-xs font-semibold uppercase tracking-wide', sameDay(d, new Date(now)) ? 'text-[var(--primary)]' : 'text-[var(--text-faint)]')}>{dayLabel(d)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {doctorIds.map((id) => (
                        <tr key={id} className="border-t border-[var(--border)] align-top">
                          <th scope="row" className="px-3 py-2 font-medium">{nameOf(id)}</th>
                          {days.map((d, i) => (
                            <td key={ymd(d)} className="px-1.5 py-2">
                              <div className="space-y-1.5">{byDay[i].filter((s) => s.doctor_id === id).map((s) => item(s, false))}</div>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
      </Card>

      {isAdmin && doctors.data && (
        <>
          <CreateShiftDialog open={creating} onClose={() => setCreating(false)} hospitalId={hospital.id} doctors={doctors.data}
            defaultDay={sameDay(start, new Date()) || start.getTime() > now ? start : new Date()} shifts={shifts.data ?? []} />
          <CancelShiftDialog shift={cancelling} doctorName={cancelling ? nameOf(cancelling.doctor_id) : ''} onClose={() => setCancelling(null)} hospitalId={hospital.id} />
        </>
      )}
    </div>
  );
}
