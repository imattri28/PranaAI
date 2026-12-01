import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { BadgeCheck, BedDouble, Check, ClipboardList, Eye, HelpCircle, Hourglass, MessageSquarePlus, Phone, PhoneCall, Search, X } from 'lucide-react';
import { ApiError, get, post, qs } from '@/lib/api';
import { dateTime, timeAgo } from '@/lib/format';
import { useDocumentTitle, useLiveInvalidation } from '@/lib/hooks';
import type { Referral, ReferralStatus } from '@/lib/types';
import {
  Alert, Badge, Button, Card, Dialog, EmptyState, ErrorState, Field, Input, PageHeader, Select, Spinner, Tabs, Textarea,
} from '@/components/ui';
import { AssessmentCard } from '@/features/care/_parts/AssessmentCard';
import { useHospital } from './context';
import { DECLINE_REASONS, hk, k, useNames, useOpenReferrals } from './_parts/api';
import { KV, ServerError, UrgencyBadge, countdown, errorMessage, useNow } from './_parts/ui';

type Tab = 'OPEN' | 'HOLDS' | 'CONFIRMED' | 'DECLINED' | 'EXPIRED' | 'CANCELLED';
const REASON_LABEL = Object.fromEntries(DECLINE_REASONS.map((r) => [r.value, r.label])) as Record<string, string>;
const EVENT_LABEL: Record<string, string> = {
  CONTACTED: 'contacted patient', INFO_REQUESTED: 'asked for more information', NOTE: 'internal note',
  BED_HELD: 'bed held', BED_RELEASED: 'bed hold ended',
};
interface BedOption { code: string; name: string; available: number; reserved: number; reported_at: string | null }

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
  hold: z.string(),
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
  const confirming = decision === 'CONFIRMED';
  const beds = useQuery({
    queryKey: [...hk.referrals(hospitalId), 'bed-options'], enabled: !!referral && confirming, staleTime: 0,
    queryFn: () => get<{ items: BedOption[] }>(`/hospitals/${hospitalId}/referrals/bed-options`),
  });
  const { register, handleSubmit, reset, watch, formState: { errors } } = useForm<RespondForm>({ resolver: zodResolver(respondSchema) });
  const respond = useMutation({
    mutationFn: (v: RespondForm) => post<Referral>(`/hospitals/${hospitalId}/referrals/${referral!.id}/respond`, {
      decision: v.decision, note: v.note.trim() || null, decline_reason: v.decision === 'DECLINED' ? v.decline_reason : null,
      hold_resource_code: v.decision === 'CONFIRMED' && v.hold ? v.hold : null,
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: hk.referrals(hospitalId) }); qc.invalidateQueries({ queryKey: hk.resources(hospitalId) }); onClose(); },
    onError: (e) => { if (e instanceof ApiError && e.status === 409) qc.invalidateQueries({ queryKey: hk.referrals(hospitalId) }); },
  });
  // Suggest the bed the request needs, if the patient asked for a hold and one is reported available.
  const suggested = useMemo(() => {
    if (!referral?.bed_hold.requested || !beds.data) return '';
    const avail = beds.data.items.filter((b) => b.available > 0);
    return (avail.find((b) => referral.required_resources.includes(b.code)) ?? avail.find((b) => b.code === 'EMERGENCY_BED'))?.code ?? '';
  }, [referral, beds.data]);
  useEffect(() => {
    if (referral) { reset({ decision, decline_reason: '', note: '', hold: suggested }); respond.reset(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [referral, decision, suggested]);
  const hold = watch('hold');
  const chosen = beds.data?.items.find((b) => b.code === hold);

  return (
    <Dialog open={!!referral} onClose={onClose} title={confirming ? `Confirm request ${referral?.reference ?? ''}` : `Decline request ${referral?.reference ?? ''}`}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Back</Button>
        <Button type="submit" form="respond-form" variant={confirming ? 'primary' : 'danger'} loading={respond.isPending}>
          {confirming ? (hold ? 'Confirm and hold the bed' : 'Confirm we can receive the patient') : 'Decline request'}
        </Button>
      </>}>
      <form id="respond-form" className="space-y-4" noValidate onSubmit={handleSubmit((v) => respond.mutate(v))}>
        <input type="hidden" {...register('decision')} />
        {confirming ? (
          <>
            {referral?.bed_hold.requested && <Alert tone="info" title="The patient asked for a bed to be held">Hold one only if you can genuinely keep it for them.</Alert>}
            <Field label="Hold a bed for this patient?" htmlFor="hold"
              hint={chosen ? `Reserved goes up by one (${chosen.available} reported available now). The hold ends when you mark arrival or release it, or automatically when it expires.` : 'Without a hold, nothing is reserved; the patient is told you will assess them on arrival.'}>
              {beds.isPending ? <Spinner label="Loading bed availability" /> : beds.isError ? <ErrorState error={beds.error} onRetry={() => beds.refetch()} /> : (
                <Select id="hold" {...register('hold')}>
                  <option value="">Do not hold a bed</option>
                  {beds.data.items.map((b) => (
                    <option key={b.code} value={b.code} disabled={b.available < 1}>{b.name} — {b.available} available{b.available < 1 ? ' (none free)' : ''}</option>
                  ))}
                </Select>
              )}
            </Field>
          </>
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
          hint={confirming ? 'For example: “Come to the emergency entrance on Gate 2 and show the reference at the desk.”' : 'Suggest an alternative if you can.'}>
          <Textarea id="respond-note" maxLength={1000} aria-invalid={!!errors.note} {...register('note')} />
        </Field>
        <ServerError error={respond.error} title="Could not send the response" />
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- note / info-request dialog
function ActionDialog({ referral, kind, onClose, hospitalId }: {
  referral: Referral | null; kind: 'INFO_REQUESTED' | 'NOTE'; onClose: () => void; hospitalId: string;
}) {
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  useEffect(() => { setNote(''); }, [referral, kind]);
  const send = useMutation({
    mutationFn: () => post<Referral>(`/hospitals/${hospitalId}/referrals/${referral!.id}/actions`, { kind, note: note.trim() }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: hk.referrals(hospitalId) }); onClose(); },
  });
  const info = kind === 'INFO_REQUESTED';
  return (
    <Dialog open={!!referral} onClose={onClose} title={info ? 'Ask the patient for more information' : 'Add an internal note'}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Back</Button>
        <Button onClick={() => send.mutate()} loading={send.isPending} disabled={!note.trim()}>{info ? 'Send to patient' : 'Save note'}</Button>
      </>}>
      <div className="space-y-3">
        <p className="text-sm text-[var(--text-muted)]">{info ? 'The patient gets this as a notification (and by SMS if they allowed it). They can reply by calling you.' : 'Visible only to your hospital’s staff. The patient never sees internal notes.'}</p>
        <Field label={info ? 'What do you need to know?' : 'Note'} htmlFor="action-note">
          <Textarea id="action-note" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <ServerError error={send.error} title="Could not save" />
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- referral card
function ReferralCard({ r, now, hospitalId, onAck, acking, ackError, onRespond, onAction }: {
  r: Referral; now: number; hospitalId: string; onAck: () => void; acking: boolean; ackError?: string;
  onRespond: (d: 'CONFIRMED' | 'DECLINED') => void; onAction: (k: 'INFO_REQUESTED' | 'NOTE') => void;
}) {
  const names = useNames();
  const qc = useQueryClient();
  const open = r.status === 'SUBMITTED' || r.status === 'ACKNOWLEDGED';
  const c = countdown(r.expires_at, now);
  const p = r.patient;
  const age = p?.approx_age ?? (p?.year_of_birth ? new Date().getFullYear() - p.year_of_birth : null);
  const contacted = useMutation({
    mutationFn: () => post<Referral>(`/hospitals/${hospitalId}/referrals/${r.id}/actions`, { kind: 'CONTACTED' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: hk.referrals(hospitalId) }),
  });
  const release = useMutation({
    mutationFn: (reason: 'ARRIVED' | 'RELEASED' | 'NO_SHOW') => post<Referral>(`/hospitals/${hospitalId}/referrals/${r.id}/release-hold`, { reason }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: hk.referrals(hospitalId) }); qc.invalidateQueries({ queryKey: hk.resources(hospitalId) }); },
  });
  const holdLeft = r.bed_hold.active && r.bed_hold.expires_at ? countdown(r.bed_hold.expires_at, now) : null;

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
              {r.bed_hold.requested && !r.bed_hold.resource_code && <Badge tone="info" icon={<BedDouble className="size-3.5" aria-hidden />}>Bed hold requested</Badge>}
              {r.bed_hold.active && <Badge tone="success" icon={<BedDouble className="size-3.5" aria-hidden />}>{r.bed_hold.resource_name} held</Badge>}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-faint)]">Received {timeAgo(r.created_at)} · {dateTime(r.created_at)}</p>
          </div>
          {open && (
            <p className={clsx('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium',
              c.soon ? 'bg-[var(--critical-soft)] text-[var(--critical-ink)]' : 'bg-[var(--bg-card-subtle)] text-[var(--text-muted)]')}>
              <Hourglass className="size-3.5" aria-hidden /><span>Expires: {c.text}</span>
            </p>
          )}
        </div>

        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KV label="Patient">
            {p?.full_name ?? 'Name not shared'}
            {(age !== null || p?.gender) && <span className="block text-xs text-[var(--text-muted)]">{[age !== null ? `about ${age} years` : null, p?.gender ? p.gender.toLowerCase() : null].filter(Boolean).join(' · ')}</span>}
          </KV>
          <KV label="Contact">
            {p?.contact_phone ? (
              <span className="flex flex-wrap items-center gap-1.5">
                <a href={`tel:${p.contact_phone}`} className="inline-flex items-center gap-1 font-medium text-[var(--primary)] hover:underline"><Phone className="size-3.5" aria-hidden />{p.contact_phone}</a>
                {p.phone_verified && <span className="inline-flex items-center gap-0.5 text-xs text-[var(--success-ink,var(--text-muted))]"><BadgeCheck className="size-3.5" aria-hidden />OTP-verified</span>}
              </span>
            ) : '—'}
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

        {r.assessment ? (
          <details open={open} className="text-sm">
            <summary className="cursor-pointer text-sm font-medium text-[var(--text-main)]">Patient’s symptom intake</summary>
            <AssessmentCard a={r.assessment} audience="hospital" className="mt-2" />
          </details>
        ) : <p className="text-xs text-[var(--text-faint)]">No symptom intake attached — the patient sent only a note.</p>}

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

        {r.bed_hold.active && holdLeft && (
          <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-card-subtle)] p-3 text-sm">
            <BedDouble className="size-4 text-[var(--primary)]" aria-hidden />
            <span className="flex-1"><strong>{r.bed_hold.resource_name}</strong> held · ends {holdLeft.text} ({dateTime(r.bed_hold.expires_at!)})</span>
            <Button size="sm" onClick={() => release.mutate('ARRIVED')} loading={release.isPending && release.variables === 'ARRIVED'}>Patient arrived</Button>
            <Button size="sm" variant="secondary" onClick={() => release.mutate('NO_SHOW')} loading={release.isPending && release.variables === 'NO_SHOW'}>No-show</Button>
            <Button size="sm" variant="ghost" onClick={() => release.mutate('RELEASED')} loading={release.isPending && release.variables === 'RELEASED'}>Release</Button>
            {release.error && <p role="alert" className="w-full text-xs text-[var(--critical-ink)]">{errorMessage(release.error)}</p>}
            <p className="w-full text-xs text-[var(--text-faint)]">“Patient arrived” removes the reservation: update occupied beds when you admit them.</p>
          </div>
        )}

        {r.timeline.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-xs font-medium text-[var(--text-muted)]">Timeline ({r.timeline.length})</summary>
            <ol className="mt-2 space-y-1 border-l border-[var(--border)] pl-3">
              {r.timeline.map((t, i) => (
                <li key={i} className="text-xs text-[var(--text-muted)]">
                  <span className="font-medium text-[var(--text-main)]">{t.kind && t.kind !== 'STATUS' ? EVENT_LABEL[t.kind] : t.to.toLowerCase()}</span> · {dateTime(t.at)}{t.note ? ` · “${t.note}”` : ''}
                </li>
              ))}
            </ol>
          </details>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-4">
          {open && r.status === 'SUBMITTED' && (
            <Button variant="secondary" onClick={onAck} loading={acking} icon={<Eye className="size-4" aria-hidden />}>Acknowledge</Button>
          )}
          {open && <Button onClick={() => onRespond('CONFIRMED')} icon={<Check className="size-4" aria-hidden />}>Confirm{r.bed_hold.requested ? ' / hold bed' : ''}</Button>}
          {open && <Button variant="danger" onClick={() => onRespond('DECLINED')} icon={<X className="size-4" aria-hidden />}>Decline</Button>}
          {(open || r.status === 'CONFIRMED') && (
            <>
              <Button variant="ghost" size="sm" onClick={() => contacted.mutate()} loading={contacted.isPending} icon={<PhoneCall className="size-4" aria-hidden />}>Mark contacted</Button>
              <Button variant="ghost" size="sm" onClick={() => onAction('INFO_REQUESTED')} icon={<HelpCircle className="size-4" aria-hidden />}>Request info</Button>
            </>
          )}
          <Button variant="ghost" size="sm" onClick={() => onAction('NOTE')} icon={<MessageSquarePlus className="size-4" aria-hidden />}>Internal note</Button>
          {ackError && <p role="alert" className="w-full text-xs text-[var(--critical-ink)]">{ackError}</p>}
          {contacted.error && <p role="alert" className="w-full text-xs text-[var(--critical-ink)]">{errorMessage(contacted.error)}</p>}
        </div>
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
  const [urgency, setUrgency] = useState('');
  const [query, setQuery] = useState('');
  const [responding, setResponding] = useState<{ r: Referral; d: 'CONFIRMED' | 'DECLINED' } | null>(null);
  const [acting, setActing] = useState<{ r: Referral; k: 'INFO_REQUESTED' | 'NOTE' } | null>(null);
  const [ackErrors, setAckErrors] = useState<Record<string, string>>({});

  const openQ = useOpenReferrals(hospital.id, 30_000);
  // The Open tab uses useOpenReferrals (key 'OPEN'). This query must never share that key: two observers with
  // different query functions on one key made a refetch call `?status=OPEN`, which the API rejects (422).
  const status = tab === 'OPEN' ? null : tab === 'HOLDS' ? 'CONFIRMED' : tab;
  const closedQ = useQuery({
    queryKey: hk.referrals(hospital.id, status ?? 'CLOSED_TABS_IDLE'), enabled: status !== null, refetchInterval: 30_000,
    queryFn: () => status ? get<{ items: Referral[]; total: number }>(`/hospitals/${hospital.id}/referrals${qs({ status, limit: 200 })}`)
      : Promise.resolve({ items: [] as Referral[], total: 0 }),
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
  const items = useMemo(() => {
    let rows = q.data?.items ?? [];
    if (tab === 'HOLDS') rows = rows.filter((r) => r.bed_hold.active);
    if (urgency) rows = rows.filter((r) => r.urgency === urgency);
    const t = query.trim().toLowerCase();
    if (t) rows = rows.filter((r) => r.reference.toLowerCase().includes(t) || (r.patient?.full_name ?? '').toLowerCase().includes(t)
      || (r.patient?.contact_phone ?? '').includes(t));
    return rows;
  }, [q.data, tab, urgency, query]);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hospital.name} title="Patient requests"
        description="Patients ask whether you can receive them before they travel. Respond quickly: requests expire automatically." />

      <Alert tone="warning" title="Confirming is not a reservation unless you hold a bed">
        Confirming tells the patient you can receive them. A bed is reserved only if you choose to hold one when confirming; the hold then shows in your bed counts until you mark arrival, release it, or it expires.
      </Alert>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onChange={setTab} items={[
          { value: 'OPEN', label: <span className="inline-flex items-center gap-1.5">Open{openCount !== undefined && <span className="rounded-full bg-[var(--bg-card-subtle)] px-1.5 text-xs tabular-nums">{openCount}</span>}</span> },
          { value: 'HOLDS', label: 'Active bed holds' },
          { value: 'CONFIRMED', label: 'Confirmed' },
          { value: 'DECLINED', label: 'Declined' },
          { value: 'EXPIRED', label: 'Expired' },
          { value: 'CANCELLED', label: 'Cancelled' },
        ]} />
        <p className="inline-flex items-center gap-1.5 text-xs text-[var(--text-faint)]" aria-live="polite">
          {q.isFetching ? 'Refreshing…' : `Updated ${timeAgo(new Date(q.dataUpdatedAt || Date.now()).toISOString())} · live, and refreshes every 30 s`}
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-faint)]" aria-hidden />
          <Input aria-label="Search requests" placeholder="Reference, patient name or phone" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
        </div>
        <Select aria-label="Filter by urgency" value={urgency} onChange={(e) => setUrgency(e.target.value)} className="w-auto">
          <option value="">All urgencies</option>
          <option value="EMERGENCY">Emergency</option><option value="URGENT">Urgent</option><option value="ROUTINE">Routine</option>
        </Select>
      </div>

      {tab === 'OPEN' && emergencies > 0 && (
        <Alert tone="danger" title={`${emergencies} emergency request${emergencies === 1 ? '' : 's'} waiting`}>
          Emergency requests are listed first. If you cannot respond in the portal, call the patient directly.
        </Alert>
      )}

      {q.isLoading ? <Spinner label="Loading requests" />
        : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
          : items.length === 0 ? (
            <Card><EmptyState title={query || urgency ? 'No requests match your filters' : tab === 'OPEN' ? 'No open requests' : tab === 'HOLDS' ? 'No beds are being held' : `No ${tab.toLowerCase()} requests`}
              icon={tab === 'HOLDS' ? <BedDouble className="size-8" aria-hidden /> : <ClipboardList className="size-8" aria-hidden />}>
              {tab === 'OPEN' ? 'New patient requests appear here instantly, and the list also refreshes every 30 seconds.' : 'Requests appear here once they reach this status.'}
            </EmptyState></Card>
          ) : (
            <div className="space-y-4">
              {items.map((r) => (
                <ReferralCard key={r.id} r={r} now={now} hospitalId={hospital.id} onAck={() => ack.mutate(r.id)}
                  acking={ack.isPending && ack.variables === r.id} ackError={ackErrors[r.id]}
                  onRespond={(d) => setResponding({ r, d })} onAction={(kind) => setActing({ r, k: kind })} />
              ))}
              {tab !== 'OPEN' && closedQ.data && closedQ.data.total > (closedQ.data.items.length) && (
                <p className="text-center text-xs text-[var(--text-faint)]">Showing the latest {closedQ.data.items.length} of {closedQ.data.total}.</p>
              )}
            </div>
          )}

      <RespondDialog referral={responding?.r ?? null} decision={responding?.d ?? 'CONFIRMED'} onClose={() => setResponding(null)} hospitalId={hospital.id} />
      <ActionDialog referral={acting?.r ?? null} kind={acting?.k ?? 'NOTE'} onClose={() => setActing(null)} hospitalId={hospital.id} />
    </div>
  );
}
