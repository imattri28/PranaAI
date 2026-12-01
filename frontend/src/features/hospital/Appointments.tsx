import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, CalendarDays, Check, LogIn, UserX, X } from 'lucide-react';
import { get, post, qs } from '@/lib/api';
import { useDocumentTitle } from '@/lib/hooks';
import { Badge, Button, Card, CardHeader, Dialog, EmptyState, ErrorState, Field, Input, PageHeader, Spinner, Textarea } from '@/components/ui';
import { type Appointment, VISIT_STATUS } from '@/features/care/Records';
import { useHospital } from './context';
import { ServerError, errorMessage } from './_parts/ui';

const isoDay = (offset: number) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

function RespondDialog({ a, decision, onClose, onDone, hospitalId }: {
  a: Appointment | null; decision: 'CONFIRMED' | 'DECLINED'; onClose: () => void; onDone: (a: Appointment) => void;
  hospitalId: string;
}) {
  const qc = useQueryClient();
  const [time, setTime] = useState('');
  const [note, setNote] = useState('');
  const send = useMutation({
    mutationFn: () => post(`/hospitals/${hospitalId}/appointments/${a!.id}/respond`,
      { decision, time: time || null, note: note.trim() || null }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['hospital', hospitalId, 'appointments'] });
      onDone(a!); setTime(''); setNote(''); onClose();
    },
  });
  const confirming = decision === 'CONFIRMED';
  return (
    <Dialog open={!!a} onClose={onClose} title={`${confirming ? 'Confirm' : 'Decline'} visit ${a?.reference ?? ''}`}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Back</Button>
        <Button variant={confirming ? 'primary' : 'danger'} loading={send.isPending} disabled={!confirming && !note.trim()}
          onClick={() => send.mutate()}>{confirming ? 'Confirm and give a token' : 'Decline'}</Button>
      </>}>
      <div className="space-y-4">
        {confirming ? (
          <>
            <p className="text-sm text-[var(--text-muted)]">The next token number for that day is given automatically. The patient is notified.</p>
            <Field label="Approximate time (optional)" htmlFor="appt-time"><Input id="appt-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
          </>
        ) : <p className="text-sm text-[var(--text-muted)]">Tell the patient why, or suggest another day.</p>}
        <Field label={confirming ? 'Note for the patient (optional)' : 'Reason for the patient'} htmlFor="appt-note">
          <Textarea id="appt-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <ServerError error={send.error} title="Could not save" />
      </div>
    </Dialog>
  );
}

/** OPD visits: requests to confirm, and the day list with check-in / complete / no-show. */
export default function Appointments() {
  const { hospital } = useHospital();
  useDocumentTitle('OPD visits');
  const qc = useQueryClient();
  const [day, setDay] = useState(isoDay(0));
  const [responding, setResponding] = useState<{ a: Appointment; d: 'CONFIRMED' | 'DECLINED' } | null>(null);
  const key = ['hospital', hospital.id, 'appointments'];
  const pending = useQuery({
    queryKey: [...key, 'requested'], refetchInterval: 60_000,
    queryFn: async () => (await get<{ items: Appointment[] }>(`/hospitals/${hospital.id}/appointments${qs({ status: 'REQUESTED' })}`)).items,
  });
  const list = useQuery({
    queryKey: [...key, day], refetchInterval: 60_000,
    queryFn: async () => (await get<{ items: Appointment[] }>(`/hospitals/${hospital.id}/appointments${qs({ day })}`)).items,
  });
  const status = useMutation({
    mutationFn: ({ id, to }: { id: string; to: 'CHECKED_IN' | 'COMPLETED' | 'NO_SHOW' }) =>
      post(`/hospitals/${hospital.id}/appointments/${id}/status`, { status: to }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  const row = (a: Appointment, actions: boolean) => (
    <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          {a.token_number ? <span className="rounded bg-[var(--primary-light)] px-1.5 font-mono text-sm text-[var(--primary-ink)]">#{a.token_number}</span> : null}
          {a.patient?.full_name ?? 'Patient'}
          <Badge tone={VISIT_STATUS[a.status].tone}>{VISIT_STATUS[a.status].label}</Badge>
        </p>
        <p className="text-sm text-[var(--text-muted)]">
          {new Date(`${a.visit_date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}, {a.session.toLowerCase()}
          {a.scheduled_time ? ` · about ${a.scheduled_time}` : ''} · {a.department?.name ?? 'General OPD'}
          {a.patient?.approx_age ? ` · about ${a.patient.approx_age} years` : ''}
        </p>
        {a.reason && <p className="text-sm">“{a.reason}”</p>}
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-faint)]">
          <span className="font-mono">{a.reference}</span> ·
          <a href={`tel:${a.patient?.contact_phone}`} className="text-[var(--primary)] hover:underline">{a.patient?.contact_phone}</a>
          {a.patient?.phone_verified && <span className="inline-flex items-center gap-0.5"><BadgeCheck className="size-3.5" aria-hidden />OTP-verified</span>}
        </p>
      </div>
      {actions && (
        <div className="flex flex-wrap gap-2">
          {a.status === 'REQUESTED' && <>
            <Button size="sm" onClick={() => setResponding({ a, d: 'CONFIRMED' })} icon={<Check className="size-4" aria-hidden />}>Confirm</Button>
            <Button size="sm" variant="danger" onClick={() => setResponding({ a, d: 'DECLINED' })} icon={<X className="size-4" aria-hidden />}>Decline</Button>
          </>}
          {a.status === 'CONFIRMED' && <>
            <Button size="sm" onClick={() => status.mutate({ id: a.id, to: 'CHECKED_IN' })} icon={<LogIn className="size-4" aria-hidden />}>Check in</Button>
            <Button size="sm" variant="ghost" onClick={() => status.mutate({ id: a.id, to: 'NO_SHOW' })} icon={<UserX className="size-4" aria-hidden />}>No-show</Button>
          </>}
          {a.status === 'CHECKED_IN' && <Button size="sm" onClick={() => status.mutate({ id: a.id, to: 'COMPLETED' })}>Mark completed</Button>}
        </div>
      )}
    </li>
  );

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hospital.name} title="OPD visits"
        description="Patients ask for an outpatient visit; you confirm it with a token number (or decline with a reason). Nothing is booked until you confirm." />

      <Card>
        <CardHeader title="Waiting for a decision" subtitle="All upcoming requests, oldest first" />
        {pending.isPending ? <Spinner /> : pending.isError ? <div className="p-5"><ErrorState error={pending.error} onRetry={() => pending.refetch()} /></div>
          : pending.data.length === 0 ? <EmptyState title="No visit requests waiting" />
            : <ul className="divide-y divide-[var(--border)]">{pending.data.map((a) => row(a, true))}</ul>}
      </Card>

      <Card>
        <CardHeader title={<span className="inline-flex items-center gap-2"><CalendarDays className="size-4" aria-hidden />Day list</span>}
          actions={<Input aria-label="Day" type="date" value={day} onChange={(e) => setDay(e.target.value)} className="w-auto" />} />
        {list.isPending ? <Spinner /> : list.isError ? <div className="p-5"><ErrorState error={list.error} onRetry={() => list.refetch()} /></div>
          : list.data.length === 0 ? <EmptyState title="No visits on this day" />
            : <ul className="divide-y divide-[var(--border)]">{list.data.map((a) => row(a, true))}</ul>}
        {status.error && <p role="alert" className="px-5 pb-4 text-sm text-[var(--critical-ink)]">{errorMessage(status.error)}</p>}
      </Card>

      {/* After a decision, show that visit's day so the confirmed visit is visible straight away. */}
      <RespondDialog a={responding?.a ?? null} decision={responding?.d ?? 'CONFIRMED'} onClose={() => setResponding(null)}
        onDone={(a) => setDay(a.visit_date)} hospitalId={hospital.id} />
    </div>
  );
}
