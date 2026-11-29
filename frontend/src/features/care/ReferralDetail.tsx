import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ClipboardList } from 'lucide-react';
import { ApiError, get, post } from '@/lib/api';
import { useCatalogue, useDocumentTitle, useLiveInvalidation } from '@/lib/hooks';
import { dateTime, humanize, timeAgo } from '@/lib/format';
import type { Referral } from '@/lib/types';
import { Alert, Button, Card, CardHeader, Dialog, EmptyState, ErrorState, Spinner } from '@/components/ui';
import { btn } from '@/features/public/_parts/content';
import { FormError } from '@/features/public/_parts/forms';
import { ContactButtons } from '@/features/public/_parts/hospital';
import { DECLINE_REASON, isOpen, REFERRAL_STATUS, ReferralStatusBadge, UrgencyBadge } from './_parts/referral';
import { AssessmentCard } from './_parts/AssessmentCard';

export default function ReferralDetail() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const catalogue = useCatalogue();
  const [confirmCancel, setConfirmCancel] = useState(false);

  const q = useQuery({
    queryKey: ['referral', id],
    queryFn: () => get<Referral>(`/referrals/${id}`),
    refetchInterval: 30_000,
  });
  useLiveInvalidation(['referral.updated'], [['referral', id]]);
  useDocumentTitle(q.data ? `Request ${q.data.reference}` : 'Request');

  const cancel = useMutation({
    mutationFn: () => post<Referral>(`/referrals/${id}/cancel`),
    onSuccess: (r) => {
      qc.setQueryData(['referral', id], r);
      qc.invalidateQueries({ queryKey: ['referrals'] });
      setConfirmCancel(false);
    },
  });

  const back = (
    <Link to="/care/referrals" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-main)]">
      <ArrowLeft className="size-4" aria-hidden />All requests
    </Link>
  );

  if (q.isPending) return <Spinner label="Loading request" />;
  if (q.isError) {
    return (
      <div className="mx-auto max-w-2xl">
        {back}
        {q.error instanceof ApiError && q.error.status === 404
          ? <Card><EmptyState icon={<ClipboardList className="size-8" aria-hidden />} title="Request not found">It may have been removed, or it belongs to another account.</EmptyState></Card>
          : <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      </div>
    );
  }

  const r = q.data;
  const meta = REFERRAL_STATUS[r.status];
  const open = isOpen(r.status);
  const label = (code: string) => catalogue.data?.service_types.find((s) => s.code === code)?.name
    ?? catalogue.data?.resource_types.find((x) => x.code === code)?.name ?? humanize(code);
  const specialty = r.specialty_code ? (catalogue.data?.specialties.find((s) => s.code === r.specialty_code)?.name ?? humanize(r.specialty_code)) : null;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {back}

      {r.urgency === 'EMERGENCY' && open && (
        <Alert tone="danger" title="Do not wait for a reply in an emergency">
          Call <a href="tel:112" className="font-bold underline">112</a> or <a href="tel:108" className="font-bold underline">108</a> now, or go to the nearest emergency department.
        </Alert>
      )}

      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-2">
          <ReferralStatusBadge status={r.status} />
          <UrgencyBadge urgency={r.urgency} />
          <span className="text-xs text-[var(--text-faint)]">Ref <span className="font-mono font-semibold text-[var(--text-main)]">{r.reference}</span></span>
        </div>
        <h1 className="mt-3 text-xl font-semibold text-[var(--text-main)]">{r.hospital.name}</h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]" aria-live="polite">{r.bed_hold.active ? "The hospital says it can receive you and is holding a bed for you (details below). It still assesses you on arrival. Take this reference with you." : meta.explain}</p>
        {open && <p className="mt-1 text-xs text-[var(--text-faint)]">If the hospital does not respond, this request expires {timeAgo(r.expires_at)} ({dateTime(r.expires_at)}). This page updates automatically.</p>}

        {r.hospital_note && (
          <div className="mt-4 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-card-subtle)] p-3 text-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-faint)]">Message from the hospital</p>
            <p className="mt-1 whitespace-pre-line text-[var(--text-main)]">{r.hospital_note}</p>
          </div>
        )}
        {r.decline_reason && <p className="mt-3 text-sm"><span className="font-medium text-[var(--text-main)]">Reason:</span> <span className="text-[var(--text-muted)]">{DECLINE_REASON[r.decline_reason] ?? humanize(r.decline_reason)}</span></p>}

        <div className="mt-4">
          {r.bed_hold.active ? (
            <Alert tone="success" title={`${r.bed_hold.resource_name ?? 'A bed'} held for you`}>
              {r.hospital.name} is holding a bed until <strong>{dateTime(r.bed_hold.expires_at!)}</strong>. Go there before then and show reference <strong className="font-mono">{r.reference}</strong>. The hospital still assesses you on arrival.
            </Alert>
          ) : r.bed_hold.released_at ? (
            <Alert tone="warning" title="The bed hold has ended">
              {r.bed_hold.release_reason === 'EXPIRED' ? 'The hold time ran out.' : r.bed_hold.release_reason === 'ARRIVED' ? 'The hospital recorded that you arrived.' : 'The hospital released the hold.'} Call the hospital before travelling.
            </Alert>
          ) : (
            <Alert tone="warning">{r.bed_hold.requested ? 'You asked for a bed to be held. Only the hospital can hold one; this page will show it if they do. ' : ''}No bed is reserved yet. The hospital decides on arrival.</Alert>
          )}
        </div>
        <div className="mt-4"><ContactButtons hospital={r.hospital} /></div>

        <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--border)] pt-4">
          {(r.status === 'DECLINED' || r.status === 'EXPIRED' || r.status === 'CANCELLED') && <Link to="/care" className={btn('primary', 'sm')}>Find another hospital</Link>}
          <Link to={`/care/hospitals/${r.hospital.id}`} className={btn('secondary', 'sm')}>Hospital details</Link>
          {open && <Button size="sm" variant="danger" onClick={() => { cancel.reset(); setConfirmCancel(true); }}>Cancel request</Button>}
        </div>
      </Card>

      <Card>
        <CardHeader title="What you asked for" />
        <dl className="grid gap-3 p-5 text-sm sm:grid-cols-2">
          <Detail term="Sent">{dateTime(r.created_at)}</Detail>
          {specialty && <Detail term="Specialty">{specialty}</Detail>}
          {r.required_services.length > 0 && <Detail term="Services">{r.required_services.map(label).join(', ')}</Detail>}
          {r.required_resources.length > 0 && <Detail term="Beds / equipment">{r.required_resources.map(label).join(', ')}</Detail>}
          {r.patient_note && <div className="sm:col-span-2"><Detail term="Your note"><span className="whitespace-pre-line">{r.patient_note}</span></Detail></div>}
        </dl>
      </Card>

      {r.assessment && (
        <Card>
          <CardHeader title="Symptom summary shared with the hospital" />
          <div className="p-5"><AssessmentCard a={r.assessment} /></div>
        </Card>
      )}

      <Card>
        <CardHeader title="Timeline" />
        <ol className="space-y-4 p-5">
          {[...r.timeline].reverse().map((e, i) => (
            <li key={`${e.at}-${i}`} className="flex gap-3">
              <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${i === 0 ? 'bg-[var(--primary)]' : 'bg-[var(--border-hover)]'}`} aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-medium text-[var(--text-main)]">{e.kind && e.kind !== 'STATUS' ? EVENT_LABEL[e.kind] : REFERRAL_STATUS[e.to as keyof typeof REFERRAL_STATUS]?.label ?? humanize(e.to)}</p>
                <p className="text-xs text-[var(--text-faint)]"><time dateTime={e.at}>{dateTime(e.at)}</time></p>
                {e.note && <p className="mt-0.5 text-sm text-[var(--text-muted)]">{e.note}</p>}
              </div>
            </li>
          ))}
        </ol>
      </Card>

      <Dialog open={confirmCancel} onClose={() => setConfirmCancel(false)} title="Cancel this request?"
        footer={<>
          <Button variant="secondary" onClick={() => setConfirmCancel(false)}>Keep request</Button>
          <Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>Cancel request</Button>
        </>}>
        <p className="text-sm text-[var(--text-muted)]">{r.hospital.name} will see that you cancelled. You can send a new request later if you need to.</p>
        {cancel.error && <div className="mt-3"><FormError error={cancel.error} /></div>}
      </Dialog>
    </div>
  );
}

const EVENT_LABEL: Record<string, string> = {
  CONTACTED: 'The hospital contacted you', INFO_REQUESTED: 'The hospital needs more information',
  NOTE: 'Hospital note', BED_HELD: 'Bed held for you', BED_RELEASED: 'Bed hold ended',
};

function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-[var(--text-faint)]">{term}</dt>
      <dd className="mt-0.5 text-[var(--text-main)]">{children}</dd>
    </div>
  );
}
