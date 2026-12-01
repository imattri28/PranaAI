import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, ClipboardList, Stethoscope } from 'lucide-react';
import { get, post } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useDocumentTitle, useLiveInvalidation } from '@/lib/hooks';
import type { Assessment, Referral } from '@/lib/types';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, Spinner } from '@/components/ui';
import { btn } from '@/features/public/_parts/content';
import { AssessmentCard, URGENCY_COPY } from './_parts/AssessmentCard';
import { FormError } from '@/features/public/_parts/forms';

export interface Appointment {
  id: string; reference: string;
  status: 'REQUESTED' | 'CONFIRMED' | 'DECLINED' | 'CANCELLED' | 'CHECKED_IN' | 'COMPLETED' | 'NO_SHOW';
  hospital: { id: string; name: string; phone: string | null }; department: { id: string; name: string } | null;
  visit_date: string; session: 'MORNING' | 'AFTERNOON'; reason: string | null; token_number: number | null;
  scheduled_time: string | null; hospital_note: string | null; created_at: string;
  patient?: { full_name: string | null; contact_phone: string; phone_verified: boolean; approx_age: number | null; gender: string | null };
}

export const VISIT_STATUS: Record<Appointment['status'], { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral' | 'info' }> = {
  REQUESTED: { label: 'Waiting for the hospital', tone: 'warning' },
  CONFIRMED: { label: 'Confirmed', tone: 'success' },
  DECLINED: { label: 'Declined', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  CHECKED_IN: { label: 'Checked in', tone: 'info' },
  COMPLETED: { label: 'Completed', tone: 'neutral' },
  NO_SHOW: { label: 'Missed', tone: 'neutral' },
};

export const visitDay = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

/** The patient's own records on Prana AI. Hospital-held medical records need ABDM and are not shown here. */
export default function Records() {
  useDocumentTitle('My records');
  const qc = useQueryClient();
  const visits = useQuery({ queryKey: ['appointments', 'mine'], queryFn: async () => (await get<{ items: Appointment[] }>('/appointments/mine')).items });
  const requests = useQuery({ queryKey: ['referrals', 'mine'], queryFn: async () => (await get<{ items: Referral[] }>('/referrals/mine')).items });
  const checks = useQuery({ queryKey: ['assessments', 'mine'], queryFn: async () => (await get<{ items: Assessment[] }>('/triage/assessments')).items });
  useLiveInvalidation(['referral.updated'], [['referrals', 'mine']]);
  const cancel = useMutation({
    mutationFn: (id: string) => post<Appointment>(`/appointments/${id}/cancel`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['appointments'] }),
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader eyebrow="Find care" title="My records"
        description="Your visits, requests and symptom checks on Prana AI. Records held by hospitals (prescriptions, reports) will be available once ABHA linking is switched on." />

      <Card>
        <CardHeader title={<span className="inline-flex items-center gap-2"><CalendarDays className="size-4" aria-hidden />OPD visits</span>}
          subtitle="Book a visit from any connected hospital's page in Find Care." />
        {visits.isPending ? <Spinner /> : visits.isError ? <div className="p-5"><ErrorState error={visits.error} onRetry={() => visits.refetch()} /></div>
          : visits.data.length === 0 ? <EmptyState title="No visits yet">Find a hospital in <Link to="/care" className="underline">Find care</Link> and choose “Book an OPD visit”.</EmptyState> : (
            <ul className="divide-y divide-[var(--border)]">
              {visits.data.map((a) => (
                <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium">{a.hospital.name}<Badge tone={VISIT_STATUS[a.status].tone}>{VISIT_STATUS[a.status].label}</Badge></p>
                    <p className="text-sm text-[var(--text-muted)]">
                      {visitDay(a.visit_date)}, {a.session.toLowerCase()}{a.department ? ` · ${a.department.name}` : ' · General OPD'}
                      {a.token_number && <> · <strong className="text-[var(--text-main)]">Token {a.token_number}</strong></>}
                      {a.scheduled_time && <> at about {a.scheduled_time}</>}
                    </p>
                    {a.hospital_note && <p className="text-sm text-[var(--text-muted)]">Hospital: {a.hospital_note}</p>}
                    <p className="text-xs text-[var(--text-faint)]">Ref <span className="font-mono">{a.reference}</span></p>
                  </div>
                  {(a.status === 'REQUESTED' || a.status === 'CONFIRMED') && (
                    <Button size="sm" variant="ghost" loading={cancel.isPending && cancel.variables === a.id} onClick={() => cancel.mutate(a.id)}>Cancel visit</Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        {cancel.error && <div className="px-5 pb-4"><FormError error={cancel.error} /></div>}
      </Card>

      <Card>
        <CardHeader title={<span className="inline-flex items-center gap-2"><ClipboardList className="size-4" aria-hidden />Requests to hospitals</span>}
          actions={<Link to="/care/referrals" className={btn('ghost', 'sm')}>All requests</Link>} />
        {requests.isPending ? <Spinner /> : requests.isError ? <div className="p-5"><ErrorState error={requests.error} onRetry={() => requests.refetch()} /></div>
          : requests.data.length === 0 ? <EmptyState title="No requests yet" /> : (
            <ul className="divide-y divide-[var(--border)]">
              {requests.data.slice(0, 5).map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                  <span><Link to={`/care/referrals/${r.id}`} className="font-medium hover:underline">{r.hospital.name}</Link> · {dateTime(r.created_at)}</span>
                  <span className="flex gap-1.5"><Badge>{r.status.toLowerCase()}</Badge>{r.bed_hold.active && <Badge tone="success">bed held</Badge>}</span>
                </li>
              ))}
            </ul>
          )}
      </Card>

      <Card>
        <CardHeader title={<span className="inline-flex items-center gap-2"><Stethoscope className="size-4" aria-hidden />Symptom checks</span>} />
        {checks.isPending ? <Spinner /> : checks.isError ? <div className="p-5"><ErrorState error={checks.error} onRetry={() => checks.refetch()} /></div>
          : checks.data.length === 0 ? <EmptyState title="No symptom checks yet" /> : (
            <ul className="divide-y divide-[var(--border)]">
              {checks.data.slice(0, 10).map((a) => (
                <li key={a.id} className="px-5 py-3">
                  <details>
                    <summary className="cursor-pointer text-sm">
                      <span className="font-medium">{dateTime(a.created_at)}</span> · {URGENCY_COPY[a.decision.urgency].label}
                      {a.decision.need ? ` · ${a.decision.need.label}` : ''} — “{a.reported.symptoms_text.slice(0, 60)}{a.reported.symptoms_text.length > 60 ? '…' : ''}”
                    </summary>
                    <AssessmentCard a={a} className="mt-2" />
                  </details>
                </li>
              ))}
            </ul>
          )}
      </Card>
    </div>
  );
}
