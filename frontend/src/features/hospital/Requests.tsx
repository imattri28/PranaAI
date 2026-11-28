import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { BedDouble, Check, Eye, Hourglass, Phone, X } from 'lucide-react';
import { ApiError, get, post, qs } from '@/lib/api';
import { dateTime, timeAgo } from '@/lib/format';
import { useDocumentTitle, useLiveInvalidation } from '@/lib/hooks';
import type { Referral, ReferralStatus } from '@/lib/types';
import {
  Alert, Badge, Button, Card, Dialog, EmptyState, ErrorState, Field, PageHeader, Select, Spinner, Tabs, Textarea,
} from '@/components/ui';
import { useHospital } from './context';
import { DECLINE_REASONS, hk, k, useNames, useOpenReferrals } from './_parts/api';
import { KV, ServerError, UrgencyBadge, countdown, errorMessage, useNow } from './_parts/ui';

type Tab = 'OPEN' | 'CONFIRMED' | 'DECLINED' | 'EXPIRED' | 'CANCELLED';
const REASON_LABEL = Object.fromEntries(DECLINE_REASONS.map((r) => [r.value, r.label])) as Record<string, string>;

function StatusBadge({ status }: { status: ReferralStatus }) {
  switch (status) {
    case 'SUBMITTED': return <Badge tone="warning" icon={<Hourglass className="size-3.5" aria-hidden />}>New · not yet seen</Badge>;
    case 'ACKNOWLEDGED': return <Badge tone="info" icon={<Eye className="size-3.5" aria-hidden />}>Seen · awaiting decision</Badge>;
    case 'CONFIRMED': return <Badge tone="success" icon={<Check className="size-3.5" aria-hidden />}>Confirmed</Badge>;
    case 'DECLINED': return <Badge tone="danger" icon={<X className="size-3.5" aria-hidden />}>Declined</Badge>;
    case 'EXPIRED': return <Badge tone="neutral">Expired</Badge>;
    default: return <Badge tone="neutral">Cancelled by patient</Badge>;
  }
}

// ---------------------------------------------------------------- respond dialog
const respondSchema = z.object({
  decision: z.enum(['CONFIRMED', 'DECLINED']),
  decline_reason: z.string(),
  note: z.string().max(1000, 'Keep the note under 1000 characters'),
}).superRefine((v, ctx) => {
  if (v.decision === 'DECLINED' && !v.decline_reason) ctx.addIssue({ code: 'custom', path: ['decline_reason'], message: 'Choose a reason for declining' });
  if (v.decision === 'DECLINED' && v.decline_reason === 'OTHER' && !v.note.trim()) ctx.addIssue({ code: 'custom', path: ['note'], message: 'Explain the reason for the patient' });
});
type RespondForm = z.infer<typeof respondSchema>;

function RespondDialog({ referral, decision, onClose, hospitalId }: {
  referral: Referral | null; decision: 'CONFIRMED' | 'DECLINED'; onClose: () => void; hospitalId: string;
}) {
  const qc = useQueryClient();
  const { register, handleSubmit, reset, formState: { errors } } = useForm<RespondForm>({ resolver: zodResolver(respondSchema) });
  const respond = useMutation({
    mutationFn: (v: RespondForm) => post<Referral>(`/hospitals/${hospitalId}/referrals/${referral!.id}/respond`, {
      decision: v.decision, note: v.note.trim() || null, decline_reason: v.decision === 'DECLINED' ? v.decline_reason : null,
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: hk.referrals(hospitalId) }); onClose(); },
    onError: (e) => { if (e instanceof ApiError && e.status === 409) qc.invalidateQueries({ queryKey: hk.referrals(hospitalId) }); },
  });
  useEffect(() => {
    if (referral) { reset({ decision, decline_reason: '', note: '' }); respond.reset(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [referral, decision]);
  const confirming = decision === 'CONFIRMED';
  return (
    <Dialog open={!!referral} onClose={onClose} title={confirming ? `Confirm request ${referral?.reference ?? ''}` : `Decline request ${referral?.reference ?? ''}`}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Back</Button>
        <Button type="submit" form="respond-form" variant={confirming ? 'primary' : 'danger'} loading={respond.isPending}>
          {confirming ? 'Confirm we can receive the patient' : 'Decline request'}
        </Button>
      </>}>
      <form id="respond-form" className="space-y-4" noValidate onSubmit={handleSubmit((v) => respond.mutate(v))}>
        <input type="hidden" {...register('decision')} />
        {confirming ? (
          <Alert tone="info" title="This is not a bed booking">
            The patient is told your hospital can receive them and is shown your emergency number. Update bed counts separately if you set a bed aside.
          </Alert>
        ) : (
          <>
            <p className="text-sm text-[var(--text-muted)]">The patient is told you cannot take the request and is asked to choose another hospital or call 108 in an emergency.</p>
            <Field label="Reason" htmlFor="decline-reason" required error={errors.decline_reason?.message}>
              <Select id="decline-reason" aria-invalid={!!errors.decline_reason} {...register('decline_reason')}>
                <option value="">Choose a reason…</option>
                {DECLINE_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </Select>
            </Field>
          </>
        )}
        <Field label={confirming ? 'Note for the patient' : 'Note for the patient (optional unless “Other”)'} htmlFor="respond-note" error={errors.note?.message}
          hint={confirming ? 'For example: “Come to the emergency entrance on Gate 2 and show reference at the desk.”' : 'Suggest an alternative if you can.'}>
          <Textarea id="respond-note" maxLength={1000} aria-invalid={!!errors.note} {...register('note')} />
        </Field>
        <ServerError error={respond.error} title="Could not send the response" />
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- referral card
function ReferralCard({ r, now, onAck, acking, ackError, onRespond }: {
  r: Referral; now: number; onAck: () => void; acking: boolean; ackError?: string; onRespond: (d: 'CONFIRMED' | 'DECLINED') => void;
}) {
  const names = useNames();
  const open = r.status === 'SUBMITTED' || r.status === 'ACKNOWLEDGED';
  const c = countdown(r.expires_at, now);
  const p = r.patient;
  const age = p?.year_of_birth ? new Date().getFullYear() - p.year_of_birth : null;
  return (
    <Card as="article" aria-labelledby={`ref-${r.id}`}
      className={clsx('overflow-hidden', r.urgency === 'EMERGENCY' && open && 'border-[var(--critical)] ring-1 ring-[var(--critical)]')}>
      {r.urgency === 'EMERGENCY' && open && (
        <div className="bg-[var(--critical)] px-5 py-1.5 text-xs font-semibold text-white">Emergency request: respond immediately or call the patient.</div>
      )}
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={`ref-${r.id}`} className="flex flex-wrap items-center gap-2 text-base font-semibold">
              <span className="font-mono">{r.reference}</span>
              <UrgencyBadge urgency={r.urgency} />
              <StatusBadge status={r.status} />
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-faint)]">Received {timeAgo(r.created_at)} · {dateTime(r.created_at)}</p>
          </div>
          {open && (
            <p className={clsx('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium',
              c.soon ? 'bg-[var(--critical-soft)] text-[var(--critical-ink)]' : 'bg-[var(--bg-card-subtle)] text-[var(--text-muted)]')}>
              <Hourglass className="size-3.5" aria-hidden />
              <span>Expires: {c.text}</span>
            </p>
          )}
        </div>

        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KV label="Patient">
            {p?.full_name ?? 'Name not shared'}
            {(age !== null || p?.gender) && <span className="block text-xs text-[var(--text-muted)]">{[age !== null ? `about ${age} years` : null, p?.gender ? p.gender.toLowerCase() : null].filter(Boolean).join(' · ')}</span>}
          </KV>
          <KV label="Contact">
            {p?.contact_phone
              ? <a href={`tel:${p.contact_phone}`} className="inline-flex items-center gap-1 font-medium text-[var(--primary)] hover:underline"><Phone className="size-3.5" aria-hidden />{p.contact_phone}</a>
              : '—'}
          </KV>
          <KV label="Needs">{r.specialty_code ? names.specialty(r.specialty_code) : 'No specialty specified'}</KV>
          <KV label="Required">
            {r.required_resources.length || r.required_services.length ? (
              <span className="flex flex-wrap gap-1">
                {r.required_resources.map((c2) => <Badge key={c2}>{names.resource(c2)}</Badge>)}
                {r.required_services.map((c2) => <Badge key={c2}>{names.service(c2)}</Badge>)}
              </span>
            ) : '—'}
          </KV>
        </dl>

        {r.patient_note && (
          <blockquote className="rounded-[var(--radius-sm)] border-l-4 border-[var(--border-hover)] bg-[var(--bg-card-subtle)] px-3 py-2 text-sm">
            <span className="block text-xs font-medium text-[var(--text-faint)]">Patient’s note</span>{r.patient_note}
          </blockquote>
        )}
        {(r.hospital_note || r.decline_reason) && (
          <div className="text-sm">
            {r.decline_reason && <p><span className="font-medium">Decline reason:</span> {REASON_LABEL[r.decline_reason] ?? r.decline_reason}</p>}
            {r.hospital_note && <p><span className="font-medium">Your note:</span> {r.hospital_note}</p>}
            {r.responded_at && <p className="text-xs text-[var(--text-faint)]">Responded {timeAgo(r.responded_at)}</p>}
          </div>
        )}

        {r.timeline.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-xs font-medium text-[var(--text-muted)]">Timeline ({r.timeline.length})</summary>
            <ol className="mt-2 space-y-1 border-l border-[var(--border)] pl-3">
              {r.timeline.map((t, i) => (
                <li key={i} className="text-xs text-[var(--text-muted)]">
                  <span className="font-medium text-[var(--text-main)]">{t.to.toLowerCase()}</span> · {dateTime(t.at)}{t.note ? ` · “${t.note}”` : ''}
                </li>
              ))}
            </ol>
          </details>
        )}

        {open && (
          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-4">
            {r.status === 'SUBMITTED' && (
              <Button variant="secondary" onClick={onAck} loading={acking} icon={<Eye className="size-4" aria-hidden />}>Acknowledge</Button>
            )}
            <Button onClick={() => onRespond('CONFIRMED')} icon={<Check className="size-4" aria-hidden />}>Confirm</Button>
            <Button variant="danger" onClick={() => onRespond('DECLINED')} icon={<X className="size-4" aria-hidden />}>Decline</Button>
            {r.status === 'SUBMITTED' && <span className="text-xs text-[var(--text-faint)]">Acknowledging tells the patient you are reviewing their request.</span>}
            {ackError && <p role="alert" className="w-full text-xs text-[var(--critical-ink)]">{ackError}</p>}
          </div>
        )}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- page
export default function Requests() {
  const { hospital } = useHospital();
  useDocumentTitle('Patient requests');
  const qc = useQueryClient();
  const now = useNow(30_000);
  const [tab, setTab] = useState<Tab>('OPEN');
  const [responding, setResponding] = useState<{ r: Referral; d: 'CONFIRMED' | 'DECLINED' } | null>(null);
  const [ackErrors, setAckErrors] = useState<Record<string, string>>({});

  const openQ = useOpenReferrals(hospital.id, 30_000);
  const closedQ = useQuery({
    queryKey: hk.referrals(hospital.id, tab), enabled: tab !== 'OPEN', refetchInterval: 30_000,
    queryFn: () => get<{ items: Referral[]; total: number }>(`/hospitals/${hospital.id}/referrals${qs({ status: tab, limit: 100 })}`),
  });
  useLiveInvalidation(['referral.updated'], [k(hk.referrals(hospital.id))]);
  const q = tab === 'OPEN' ? openQ : closedQ;

  const ack = useMutation({
    mutationFn: (id: string) => post<Referral>(`/hospitals/${hospital.id}/referrals/${id}/acknowledge`),
    onMutate: (id) => setAckErrors((p) => { const n = { ...p }; delete n[id]; return n; }),
    onSuccess: () => qc.invalidateQueries({ queryKey: hk.referrals(hospital.id) }),
    onError: (e, id) => {
      setAckErrors((p) => ({ ...p, [id]: errorMessage(e) }));
      if (e instanceof ApiError && e.status === 409) qc.invalidateQueries({ queryKey: hk.referrals(hospital.id) });
    },
  });

  const openCount = openQ.data?.items.length;
  const emergencies = openQ.data?.items.filter((r) => r.urgency === 'EMERGENCY').length ?? 0;
  const items = q.data?.items ?? [];

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hospital.name} title="Patient requests"
        description="Patients ask whether you can receive them before they travel. Respond quickly: requests expire automatically." />

      <Alert tone="warning" title="Confirming is not a reservation">
        Confirming tells the patient you can receive them. It does not reserve a bed — update bed counts separately.
      </Alert>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onChange={setTab} items={[
          { value: 'OPEN', label: <span className="inline-flex items-center gap-1.5">Open{openCount !== undefined && <span className="rounded-full bg-[var(--bg-card-subtle)] px-1.5 text-xs tabular-nums">{openCount}</span>}</span> },
          { value: 'CONFIRMED', label: 'Confirmed' },
          { value: 'DECLINED', label: 'Declined' },
          { value: 'EXPIRED', label: 'Expired' },
          { value: 'CANCELLED', label: 'Cancelled' },
        ]} />
        <p className="inline-flex items-center gap-1.5 text-xs text-[var(--text-faint)]" aria-live="polite">
          {q.isFetching ? 'Refreshing…' : `Updated ${timeAgo(new Date(q.dataUpdatedAt || Date.now()).toISOString())} · refreshes every 30 s`}
        </p>
      </div>

      {tab === 'OPEN' && emergencies > 0 && (
        <Alert tone="danger" title={`${emergencies} emergency request${emergencies === 1 ? '' : 's'} waiting`}>
          Emergency requests are listed first. If you cannot respond in the portal, call the patient directly.
        </Alert>
      )}

      {q.isLoading ? <Spinner label="Loading requests" />
        : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
          : items.length === 0 ? (
            <Card><EmptyState title={tab === 'OPEN' ? 'No open requests' : `No ${tab.toLowerCase()} requests`} icon={<BedDouble className="size-8" aria-hidden />}>
              {tab === 'OPEN' ? 'New patient requests appear here instantly, and the list also refreshes every 30 seconds.' : 'Requests appear here once they reach this status.'}
            </EmptyState></Card>
          ) : (
            <div className="space-y-4">
              {items.map((r) => (
                <ReferralCard key={r.id} r={r} now={now} onAck={() => ack.mutate(r.id)} acking={ack.isPending && ack.variables === r.id}
                  ackError={ackErrors[r.id]} onRespond={(d) => setResponding({ r, d })} />
              ))}
              {tab !== 'OPEN' && closedQ.data && closedQ.data.total > items.length && (
                <p className="text-center text-xs text-[var(--text-faint)]">Showing the latest {items.length} of {closedQ.data.total}.</p>
              )}
            </div>
          )}

      <RespondDialog referral={responding?.r ?? null} decision={responding?.d ?? 'CONFIRMED'} onClose={() => setResponding(null)} hospitalId={hospital.id} />
    </div>
  );
}
