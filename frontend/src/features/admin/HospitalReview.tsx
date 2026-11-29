import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, ArrowRight, Mail, MapPin, Phone, UserPlus } from 'lucide-react';
import {
  Alert, Badge, Button, Card, CardHeader, DemoBadge, Dialog, EmptyState, ErrorState, Field, Input, PageHeader, Spinner, Textarea,
} from '@/components/ui';
import { ApiError, get, post } from '@/lib/api';
import { useDocumentTitle } from '@/lib/hooks';
import { dateTime, humanize } from '@/lib/format';
import { adminKeys, applyServerErrors, errorMessage, REASON_REQUIRED, TRANSITIONS } from './_parts/data';
import type { AdminHospital, Applicant, InviteResult, VerificationEntry, VerificationResult, VerificationStatus } from './_parts/types';
import { InviteLinkNotice, shortId, verificationLabel, VerificationChip } from './_parts/ui';

const ACTION_COPY: Record<VerificationStatus, { verb: string; description: string; variant: 'primary' | 'secondary' | 'danger' }> = {
  UNDER_REVIEW: { verb: 'Start review', description: 'Mark the application as being checked. Nothing changes for patients yet.', variant: 'secondary' },
  VERIFIED: { verb: 'Verify hospital', description: 'The hospital becomes visible to patients and is counted in command-centre analytics. When verifying a new application, the applicant is invited as hospital administrator.', variant: 'primary' },
  REJECTED: { verb: 'Reject', description: 'Decline the application or delist the hospital. A reason is required and is recorded in the audit log.', variant: 'danger' },
  SUSPENDED: { verb: 'Suspend', description: 'Hide the hospital from patients and remove it from analytics until reinstated. A reason is required.', variant: 'danger' },
  PENDING: { verb: 'Pending', description: '', variant: 'secondary' },
};

export default function HospitalReview() {
  const { id = '' } = useParams<{ id: string }>();
  const hospital = useQuery({ queryKey: adminKeys.hospital(id), queryFn: () => get<AdminHospital>(`/hospitals/${id}`), enabled: !!id });
  const history = useQuery({
    queryKey: adminKeys.verifications(id), enabled: !!id,
    queryFn: async () => (await get<{ items: VerificationEntry[] }>(`/admin/hospitals/${id}/verifications`)).items,
  });
  const [inviteOpen, setInviteOpen] = useState(false);
  useDocumentTitle(hospital.data ? `Review · ${hospital.data.name}` : 'Hospital review');
  const h = hospital.data;
  const applicant = history.data?.find((v) => v.evidence?.applicant)?.evidence?.applicant;

  return (
    <>
      <Link to="/admin/hospitals" className="mb-3 inline-flex items-center gap-1 text-sm text-[var(--text-muted)] hover:text-[var(--text-main)]"><ArrowLeft className="size-4" aria-hidden />Onboarding queue</Link>
      {hospital.isLoading ? <Spinner label="Loading hospital" />
        : hospital.isError ? (hospital.error instanceof ApiError && hospital.error.status === 404
          ? <Alert tone="warning" title="Hospital not found">It may have been removed. Return to the queue.</Alert>
          : <ErrorState error={hospital.error} onRetry={() => hospital.refetch()} />)
          : h && (
            <>
              <PageHeader eyebrow={`${h.code} · ${h.district.name} district`}
                title={<span className="inline-flex flex-wrap items-center gap-2">{h.name}<VerificationChip status={h.verification_status} /><DemoBadge show={h.is_synthetic} /></span>}
                description={`${humanize(h.hospital_type)} · ${humanize(h.ownership)} · registered ${dateTime(h.created_at)}`}
                actions={<Button variant="secondary" icon={<UserPlus className="size-4" aria-hidden />} onClick={() => setInviteOpen(true)}>Invite hospital administrator</Button>} />
              <div className="grid gap-6 lg:grid-cols-3">
                <div className="space-y-6 lg:col-span-2">
                  {h.claimed_listing && (
                    <Alert tone={h.claimed_listing.far ? 'warning' : 'info'} title={`Claims the OpenStreetMap listing “${h.claimed_listing.name}”`}>
                      {h.claimed_listing.distance_m !== null && <>The applicant's location is {h.claimed_listing.distance_m >= 1000
                        ? `${(h.claimed_listing.distance_m / 1000).toFixed(1)} km` : `${h.claimed_listing.distance_m} m`} from where OpenStreetMap places it.{' '}</>}
                      {h.claimed_listing.far && <strong>That is far — confirm this is the same facility before verifying. </strong>}
                      {h.claimed_listing.linked ? 'Linked: the listing now shows as this hospital.' : 'Verifying links the listing to this hospital, so it stops appearing as “not connected”.'}
                      {h.claimed_listing.url && <> <a href={h.claimed_listing.url} target="_blank" rel="noopener noreferrer" className="font-medium underline">View on OpenStreetMap</a></>}
                    </Alert>
                  )}
                  <FacilityCard h={h} />
                  <HistoryCard q={history} />
                </div>
                <div className="space-y-6">
                  <DecisionPanel h={h} />
                  <ApplicantCard applicant={applicant} loading={history.isLoading} />
                </div>
              </div>
              <InviteAdminDialog open={inviteOpen} onClose={() => setInviteOpen(false)} hospital={h} />
            </>
          )}
    </>
  );
}

function Dl({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs font-medium uppercase tracking-wide text-[var(--text-faint)]">{k}</dt>
          <dd className="mt-0.5 break-words text-sm text-[var(--text-main)]">{v || <span className="text-[var(--text-faint)]">Not provided</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

function FacilityCard({ h }: { h: AdminHospital }) {
  return (
    <Card>
      <CardHeader title="Facility details" subtitle="As submitted by the applicant or last updated by the hospital" />
      <div className="space-y-5 p-5">
        <Dl items={[
          ['Registration number', h.registration_number],
          ['Health Facility Registry ID', h.hfr_id],
          ['Type', humanize(h.hospital_type)],
          ['Ownership', humanize(h.ownership)],
          ['Address', `${h.address_line}, ${h.city}${h.pincode ? ` ${h.pincode}` : ''}`],
          ['District', `${h.district.name}${h.district.division ? ` (${h.district.division} division)` : ''}`],
          ['Location', <a key="loc" className="inline-flex items-center gap-1 text-[var(--primary)] hover:underline" target="_blank" rel="noreferrer"
            href={`https://www.openstreetmap.org/?mlat=${h.location.lat}&mlon=${h.location.lon}#map=16/${h.location.lat}/${h.location.lon}`}>
            <MapPin className="size-3.5" aria-hidden />{h.location.lat.toFixed(4)}, {h.location.lon.toFixed(4)}</a>],
          ['Hours', h.is_24x7 ? 'Open 24×7' : h.operating_hours ? Object.entries(h.operating_hours).map(([d, w]) => `${d}: ${w.map(([a, b]) => `${a}–${b}`).join(', ')}`).join(' · ') : null],
          ['Phone', h.phone],
          ['Emergency phone', h.emergency_phone],
          ['Email', h.email],
          ['Website', h.website && <a key="web" href={h.website} target="_blank" rel="noreferrer" className="text-[var(--primary)] hover:underline">{h.website}</a>],
          ['Verified at', h.verified_at ? dateTime(h.verified_at) : null],
          ['Record active', h.is_active ? 'Yes' : 'No'],
        ]} />
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-[var(--text-faint)]">Declared services ({h.services.length})</p>
          {h.services.length === 0 ? <p className="text-sm text-[var(--text-faint)]">No services declared yet.</p> : (
            <div className="flex flex-wrap gap-1.5">
              {h.services.map((s) => <Badge key={s.service_code} tone={s.status === 'AVAILABLE' ? 'success' : s.status === 'LIMITED' ? 'warning' : 'neutral'}>{s.name} · {humanize(s.status).toLowerCase()}</Badge>)}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

function ApplicantCard({ applicant, loading }: { applicant: Applicant | undefined; loading: boolean }) {
  return (
    <Card>
      <CardHeader title="Applicant evidence" subtitle="Submitted with the registration. Verify identity and authority independently before approving." />
      <div className="p-5">
        {loading ? <Spinner /> : !applicant ? <p className="text-sm text-[var(--text-muted)]">No applicant on file — this record was created directly by platform operations.</p> : (
          <div className="space-y-2 text-sm">
            <p className="font-semibold text-[var(--text-main)]">{applicant.full_name}</p>
            <p className="text-[var(--text-muted)]">{applicant.designation}</p>
            <p className="flex items-center gap-2"><Mail className="size-4 text-[var(--text-faint)]" aria-hidden /><a href={`mailto:${applicant.email}`} className="text-[var(--primary)] hover:underline">{applicant.email}</a></p>
            <p className="flex items-center gap-2"><Phone className="size-4 text-[var(--text-faint)]" aria-hidden /><a href={`tel:${applicant.phone}`} className="text-[var(--primary)] hover:underline">{applicant.phone}</a></p>
          </div>
        )}
      </div>
    </Card>
  );
}

function HistoryCard({ q }: { q: { data?: VerificationEntry[]; isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown } }) {
  return (
    <Card>
      <CardHeader title="Verification history" subtitle="Every status change with reviewer and reason, oldest first" />
      <div className="p-5">
        {q.isLoading ? <Spinner /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
          : !q.data?.length ? <EmptyState title="No history recorded" /> : (
            <ol className="relative space-y-5 border-l border-[var(--border)] pl-5">
              {q.data.map((v) => (
                <li key={v.id} className="relative">
                  <span className="absolute -left-[26px] top-1 size-3 rounded-full border-2 border-[var(--bg-card)] bg-[var(--primary)]" aria-hidden />
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    {v.from_status ? <><VerificationChip status={v.from_status} /><ArrowRight className="size-3.5 text-[var(--text-faint)]" aria-label="to" /></> : <span className="text-[var(--text-muted)]">Created as</span>}
                    <VerificationChip status={v.to_status} />
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-faint)]">
                    {dateTime(v.decided_at)} · {v.decided_by ? <>reviewer <span className="font-mono" title={v.decided_by}>{shortId(v.decided_by)}</span></> : 'public registration form'}
                  </p>
                  {v.notes && <p className="mt-1.5 whitespace-pre-wrap rounded-[var(--radius-sm)] bg-[var(--bg-card-subtle)] px-3 py-2 text-sm text-[var(--text-main)]">{v.notes}</p>}
                  {v.evidence?.applicant && <p className="mt-1.5 text-xs text-[var(--text-muted)]">Applicant evidence attached: {v.evidence.applicant.full_name}, {v.evidence.applicant.designation}</p>}
                </li>
              ))}
            </ol>
          )}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- decision
const decisionSchema = z.object({
  to_status: z.enum(['UNDER_REVIEW', 'VERIFIED', 'REJECTED', 'SUSPENDED'], { required_error: 'Choose a decision' }),
  notes: z.string().max(2000, 'Keep the note under 2000 characters').optional(),
}).superRefine((v, ctx) => {
  if (REASON_REQUIRED.includes(v.to_status) && !(v.notes ?? '').trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['notes'], message: 'A reason is required to reject or suspend' });
  }
});
type DecisionForm = z.infer<typeof decisionSchema>;

function DecisionPanel({ h }: { h: AdminHospital }) {
  const qc = useQueryClient();
  const allowed = TRANSITIONS[h.verification_status] ?? [];
  const [result, setResult] = useState<VerificationResult | null>(null);
  const form = useForm<DecisionForm>({ resolver: zodResolver(decisionSchema), defaultValues: { notes: '' } });
  const chosen = form.watch('to_status');
  const m = useMutation({
    mutationFn: (v: DecisionForm) => post<VerificationResult>(`/admin/hospitals/${h.id}/verification`, { to_status: v.to_status, notes: v.notes?.trim() || null }),
    onSuccess: (r) => {
      setResult(r);
      form.reset({ notes: '' });
      void qc.invalidateQueries({ queryKey: adminKeys.hospitals });
      void qc.invalidateQueries({ queryKey: ['analytics'] });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'REASON_REQUIRED') form.setError('notes', { message: e.message });
      else if (e instanceof ApiError && e.code === 'INVALID_TRANSITION') void qc.invalidateQueries({ queryKey: adminKeys.hospital(h.id) });
      else applyServerErrors(e, form.setError, ['notes', 'to_status']);
    },
  });
  const reasonNeeded = chosen ? REASON_REQUIRED.includes(chosen) : false;

  return (
    <Card>
      <CardHeader title="Decision" subtitle={`Current status: ${verificationLabel(h.verification_status)}`} />
      <div className="space-y-4 p-5">
        {result && (
          <div className="space-y-3">
            <Alert tone="success" title={`Hospital is now ${verificationLabel(result.verification_status).toLowerCase()}`}>
              {result.verification_status === 'VERIFIED' && (result.applicant_invited ? 'The applicant was invited as hospital administrator.' : 'No applicant was invited (none on file, or an administrator already exists). Use “Invite hospital administrator” if needed.')}
            </Alert>
            {result.applicant_invited && <InviteLinkNotice url={result.invite_url} />}
          </div>
        )}
        {allowed.length === 0 ? <p className="text-sm text-[var(--text-muted)]">No further transitions are available from this status.</p> : (
          <form onSubmit={form.handleSubmit((v) => m.mutate(v))} className="space-y-4" noValidate>
            <fieldset>
              <legend className="mb-2 text-sm font-medium text-[var(--text-main)]">Move to</legend>
              <div className="space-y-2">
                {allowed.map((s) => (
                  <label key={s} className={`flex cursor-pointer gap-3 rounded-[var(--radius-sm)] border p-3 ${chosen === s ? 'border-[var(--primary)] bg-[var(--primary-light)]/40' : 'border-[var(--border)] hover:border-[var(--border-hover)]'}`}>
                    <input type="radio" value={s} {...form.register('to_status')} className="mt-1 accent-[var(--primary)]" />
                    <span>
                      <span className="flex items-center gap-2 text-sm font-medium"><VerificationChip status={s} />{REASON_REQUIRED.includes(s) && <span className="text-xs text-[var(--text-faint)]">reason required</span>}</span>
                      <span className="mt-1 block text-xs text-[var(--text-muted)]">{ACTION_COPY[s].description}</span>
                    </span>
                  </label>
                ))}
              </div>
              {form.formState.errors.to_status && <p role="alert" className="mt-1.5 text-xs text-[var(--critical-ink)]">{form.formState.errors.to_status.message}</p>}
            </fieldset>
            <Field label={reasonNeeded ? 'Reason' : 'Reviewer note'} htmlFor="decision-notes" required={reasonNeeded}
              error={form.formState.errors.notes?.message} hint="Recorded in the verification history and audit log.">
              <Textarea id="decision-notes" aria-invalid={!!form.formState.errors.notes} {...form.register('notes')}
                placeholder={reasonNeeded ? 'Explain the decision so the hospital and future reviewers understand it' : 'Optional: what was checked'} />
            </Field>
            {m.isError && !(m.error instanceof ApiError && m.error.code === 'REASON_REQUIRED') && (
              <Alert tone="danger" title="Decision not saved">{errorMessage(m.error)}</Alert>
            )}
            <Button type="submit" className="w-full" loading={m.isPending} disabled={!chosen} variant={chosen ? ACTION_COPY[chosen].variant : 'primary'}>
              {chosen ? ACTION_COPY[chosen].verb : 'Choose a decision'}
            </Button>
          </form>
        )}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- invite administrator
const inviteSchema = z.object({
  full_name: z.string().trim().min(2, 'Enter the full name').max(160),
  email: z.string().trim().email('Enter a valid email address'),
});
type InviteForm = z.infer<typeof inviteSchema>;

function InviteAdminDialog({ open, onClose, hospital }: { open: boolean; onClose: () => void; hospital: AdminHospital }) {
  const qc = useQueryClient();
  const [result, setResult] = useState<{ r: InviteResult; email: string } | null>(null);
  const form = useForm<InviteForm>({ resolver: zodResolver(inviteSchema), defaultValues: { full_name: '', email: '' } });
  const m = useMutation({
    mutationFn: (v: InviteForm) => post<InviteResult>(`/admin/hospitals/${hospital.id}/admins`, { ...v, role: 'HOSPITAL_ADMIN' }),
    onSuccess: (r, v) => { setResult({ r, email: v.email }); void qc.invalidateQueries({ queryKey: ['admin', 'users'] }); },
    onError: (e) => { applyServerErrors(e, form.setError, ['full_name', 'email']); },
  });
  const close = () => { onClose(); setResult(null); form.reset(); m.reset(); };
  return (
    <Dialog open={open} onClose={close} title="Invite hospital administrator"
      footer={result ? <Button onClick={close}>Done</Button> : <>
        <Button variant="secondary" onClick={close}>Cancel</Button>
        <Button type="submit" form="invite-admin-form" loading={m.isPending}>Send invitation</Button>
      </>}>
      {result ? <InviteLinkNotice url={result.r.invite_url} email={result.email} /> : (
        <form id="invite-admin-form" className="space-y-4" noValidate onSubmit={form.handleSubmit((v) => m.mutate(v))}>
          <p className="text-sm text-[var(--text-muted)]">The person will administer <span className="font-medium text-[var(--text-main)]">{hospital.name}</span>: staff, resources, integrations and profile. They set their own password from the invitation.</p>
          <Field label="Full name" htmlFor="ia-name" required error={form.formState.errors.full_name?.message}>
            <Input id="ia-name" autoComplete="off" aria-invalid={!!form.formState.errors.full_name} {...form.register('full_name')} />
          </Field>
          <Field label="Work email" htmlFor="ia-email" required error={form.formState.errors.email?.message}>
            <Input id="ia-email" type="email" autoComplete="off" aria-invalid={!!form.formState.errors.email} {...form.register('email')} />
          </Field>
          {m.isError && <Alert tone="danger" title="Invitation not sent">{errorMessage(m.error)}</Alert>}
        </form>
      )}
    </Dialog>
  );
}
