import { useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Building2, LogIn, Send } from 'lucide-react';
import { ApiError, get, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDocumentTitle } from '@/lib/hooks';
import type { Assessment, Referral, Urgency } from '@/lib/types';
import { Alert, Button, Card, CardHeader, Checkbox, EmptyState, ErrorState, Field, Input, Select, Spinner, Textarea } from '@/components/ui';
import { btn } from '@/features/public/_parts/content';
import { FormError, normaliseIndianMobile, serverFieldErrors } from '@/features/public/_parts/forms';
import { AvailabilitySection, HospitalHeader, RosterSection, ServicesSection, useHospital } from '@/features/public/_parts/hospital';
import { useRuleset } from './_parts/ruleset';
import { AssessmentCard } from './_parts/AssessmentCard';
import { ResultsMap } from './_parts/ResultsMap';
import { BookVisitCard } from './_parts/BookVisitCard';
import { useFamily } from './_parts/FamilyContacts';

const URGENCY_RANK: Record<Urgency, number> = { ROUTINE: 0, URGENT: 1, EMERGENCY: 2 };

function newRequestId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, '');
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}

const schema = z.object({
  need: z.string().max(40),
  urgency: z.enum(['ROUTINE', 'URGENT', 'EMERGENCY']),
  note: z.string().max(1000, 'Please keep the note under 1000 characters'),
  contact_phone: z.string().refine((v) => !v.trim() || normaliseIndianMobile(v) !== null, 'Enter a 10-digit Indian mobile number'),
  bed_hold: z.boolean(),
  notify_family: z.boolean(),
  consent: z.boolean().refine((v) => v, 'You must agree to share these details for the hospital to see your request'),
});
type FormValues = z.infer<typeof schema>;

export default function CareHospital() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const hospital = useHospital(id);
  useDocumentTitle(hospital.data?.name ?? 'Hospital');
  const formRef = useRef<HTMLDivElement>(null);
  const wantsRequest = params.get('request') === '1';
  const lat = Number(params.get('lat')); const lon = Number(params.get('lon'));
  const origin = params.get('lat') && params.get('lon') && Number.isFinite(lat) && Number.isFinite(lon)
    ? { lat, lon, place: 'Your search location' } : null;
  const navigate = useNavigate();

  useEffect(() => {
    if (wantsRequest && hospital.data) formRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [wantsRequest, hospital.data]);

  if (hospital.isPending) return <Spinner label="Loading hospital" />;
  if (hospital.isError) {
    if (hospital.error instanceof ApiError && hospital.error.status === 404) {
      return (
        <Card>
          <EmptyState icon={<Building2 className="size-8" aria-hidden />} title="Hospital not found"
            action={<Link to="/care" className={btn('primary')}>Find care</Link>}>
            This hospital is not listed, or it is no longer verified on Prana AI.
          </EmptyState>
        </Card>
      );
    }
    return <ErrorState error={hospital.error} onRetry={() => hospital.refetch()} />;
  }
  const h = hospital.data;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <button type="button" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/care'))}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-main)]">
        <ArrowLeft className="size-4" aria-hidden />Back
      </button>
      <HospitalHeader hospital={h}
        actions={<a href="#request" className={btn('primary')} onClick={(e) => { e.preventDefault(); formRef.current?.scrollIntoView?.({ behavior: 'smooth' }); }}>Ask this hospital to confirm</a>} />
      {origin && (
        <ResultsMap origin={origin} results={[]} height={300}
          selected={{ id: h.id, name: h.name, lat: h.location.lat, lon: h.location.lon }} onSelect={() => undefined} />
      )}
      <AvailabilitySection hospitalId={h.id} />
      <div ref={formRef} id="request" className="scroll-mt-20">
        <RequestCard hospitalId={h.id} hospitalName={h.name} initialNeed={params.get('need') ?? ''}
          assessmentId={params.get('assessment')} initialUrgency={params.get('urgency')} />
      </div>
      <ServicesSection services={h.services} />
      <BookVisitCard hospitalId={h.id} hospitalName={h.name} />
      <RosterSection hospitalId={h.id} />
    </div>
  );
}

function RequestCard({ hospitalId, hospitalName, initialNeed, assessmentId, initialUrgency }: {
  hospitalId: string; hospitalName: string; initialNeed: string; assessmentId: string | null; initialUrgency: string | null;
}) {
  const { user, ready, hasRole } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const ruleset = useRuleset();
  const needs = ruleset.data?.needs ?? [];
  // One key per form: a double click or a network retry returns the same request instead of creating a second.
  const requestId = useRef(newRequestId());
  const assessment = useQuery({
    queryKey: ['assessment', assessmentId], enabled: !!assessmentId && !!user, staleTime: Infinity,
    queryFn: () => get<Assessment>(`/triage/assessments/${assessmentId}`),
  });
  const minUrgency: Urgency = assessment.data?.decision.urgency ?? 'ROUTINE';
  const family = useFamily();

  const { register, handleSubmit, watch, setValue, setError, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      need: initialNeed, urgency: initialUrgency === 'EMERGENCY' || initialUrgency === 'URGENT' ? initialUrgency : 'ROUTINE',
      note: '', contact_phone: '', bed_hold: initialUrgency === 'EMERGENCY', notify_family: false, consent: false,
    },
  });
  const need = watch('need');
  const urgency = watch('urgency');

  // Default urgency follows the chosen need; the patient can still change it.
  useEffect(() => {
    const n = needs.find((x) => x.code === need);
    if (n && (n.urgency === 'ROUTINE' || n.urgency === 'URGENT' || n.urgency === 'EMERGENCY')) setValue('urgency', n.urgency);
  }, [need, needs, setValue]);
  // Never below what the safety rules found for this intake (the server enforces the same).
  useEffect(() => {
    if (URGENCY_RANK[urgency] < URGENCY_RANK[minUrgency]) setValue('urgency', minUrgency);
    if (assessment.data?.decision.need && !need) setValue('need', assessment.data.decision.need.code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minUrgency, assessment.data]);

  const submit = useMutation({
    mutationFn: (v: FormValues) => post<Referral>('/referrals', {
      hospital_id: hospitalId,
      need_code: v.need || null,
      urgency: v.urgency,
      patient_note: v.note.trim() || null,
      contact_phone: v.contact_phone.trim() ? normaliseIndianMobile(v.contact_phone) : null,
      share_consent: v.consent,
      assessment_id: assessmentId && assessment.data ? assessmentId : null,
      bed_hold_requested: v.bed_hold,
      notify_family: v.notify_family && v.urgency !== 'ROUTINE',
      client_request_id: requestId.current,
    }),
    onSuccess: (r) => {
      qc.setQueryData(['referral', r.id], r);
      qc.invalidateQueries({ queryKey: ['referrals'] });
      qc.invalidateQueries({ queryKey: ['consents'] });
      navigate(`/care/referrals/${r.id}`);
    },
  });
  const extra = submit.error ? Object.values(serverFieldErrors(submit.error)) : [];
  const errCode = submit.error instanceof ApiError ? submit.error.code : null;

  const notice = (
    <Alert tone="warning" title="This is not a bed booking">
      The hospital will tell you whether it can receive you. The hospital decides on arrival. If it is an emergency, do not wait — call 112 or 108.
    </Alert>
  );

  if (!ready) return <Card><Spinner label="Checking your sign-in" /></Card>;

  if (!user || !hasRole('PATIENT')) {
    return (
      <Card>
        <CardHeader title="Ask this hospital to confirm" subtitle="Send a short request so hospital staff can tell you whether they can receive you." />
        <div className="space-y-4 p-5">
          {notice}
          {user ? (
            <Alert tone="info">You are signed in with a staff account. Patient requests need a patient account, signed in with a mobile number.</Alert>
          ) : (
            <>
              <p className="text-sm text-[var(--text-muted)]">To send a request, sign in with your mobile number. It takes about a minute and you will come straight back here.</p>
              <Button icon={<LogIn className="size-4" aria-hidden />}
                onClick={() => navigate('/care/login', { state: { from: `${location.pathname}?request=1${initialNeed ? `&need=${encodeURIComponent(initialNeed)}` : ''}` } })}>
                Sign in to continue
              </Button>
            </>
          )}
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader title="Ask this hospital to confirm" subtitle="Hospital staff will see your request and reply here. You will also get a notification." />
      <form className="space-y-4 p-5" onSubmit={handleSubmit((v) => {
        // Patients who signed in by email or Google have no verified phone: the hospital still needs one to call.
        if (!user.phone && !v.contact_phone.trim()) {
          setError('contact_phone', { message: 'Enter a phone number the hospital can call' });
          return;
        }
        submit.mutate(v);
      })} noValidate>
        {notice}
        <Field label="What do you need?" htmlFor="need" hint="Helps the hospital check the right beds, equipment and specialist.">
          <Select id="need" {...register('need')} disabled={ruleset.isPending}>
            <option value="">Not specified</option>
            {needs.map((n) => <option key={n.code} value={n.code}>{n.label}</option>)}
          </Select>
        </Field>
        <Field label="How urgent is it?" htmlFor="urgency" required>
          <Select id="urgency" {...register('urgency')}>
            <option value="ROUTINE" disabled={URGENCY_RANK[minUrgency] > 0}>Routine — in the next few days</option>
            <option value="URGENT" disabled={URGENCY_RANK[minUrgency] > 1}>Urgent — today</option>
            <option value="EMERGENCY">Emergency — right now</option>
          </Select>
        </Field>
        {urgency === 'EMERGENCY' && (
          <Alert tone="danger" title="Call 112 or 108 now">
            Do not wait for the hospital to reply. <a className="font-bold underline" href="tel:112">Call 112</a> or <a className="font-bold underline" href="tel:108">108</a>. Emergency requests expire after 30 minutes.
          </Alert>
        )}
        {assessmentId && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-[var(--text-main)]">Your symptom summary will be sent with this request</p>
            {assessment.isPending ? <Spinner label="Loading your symptom summary" />
              : assessment.isError ? <Alert tone="warning">We could not load your symptom summary, so it will not be attached. You can describe the problem in the note.</Alert>
                : <AssessmentCard a={assessment.data} audience="hospital" />}
          </div>
        )}
        {urgency !== 'ROUTINE' && (
          <div className="rounded-[var(--radius-sm)] border border-[var(--border)] p-3">
            {family.data && family.data.items.length > 0 ? (
              <>
                <Checkbox {...register('notify_family')} label={<><strong>Text my family contacts</strong> ({family.data.items.map((c) => c.name).join(', ')})</>} />
                <p className="mt-1 pl-6 text-xs text-[var(--text-muted)]">They get the hospital name, its phone number and your request reference by SMS.</p>
              </>
            ) : (
              <p className="text-xs text-[var(--text-muted)]">Want your family told when you send an urgent request? Add them under <Link to="/care/profile" className="underline">Profile → Family contacts</Link>.</p>
            )}
          </div>
        )}
        <div className="rounded-[var(--radius-sm)] border border-[var(--border)] p-3">
          <Checkbox {...register('bed_hold')} label={<><strong>Ask the hospital to hold a bed for me</strong></>} />
          <p className="mt-1 pl-6 text-xs text-[var(--text-muted)]">Only the hospital can hold a bed. If it does, you will be told which bed and until when (usually an hour). If it does not, you can still go there — it will assess you on arrival.</p>
        </div>
        <Field label="Note for the hospital (optional)" htmlFor="note" error={errors.note?.message}
          hint="Briefly describe the problem. Do not include information you do not want the hospital to see.">
          <Textarea id="note" rows={3} maxLength={1000} {...register('note')} />
        </Field>
        <Field label={user.phone ? 'Phone number the hospital should call (optional)' : 'Phone number the hospital should call'} htmlFor="contact_phone"
          required={!user.phone} error={errors.contact_phone?.message}
          hint={user.phone ? `Leave blank to use ${user.phone} (verified).` : 'You signed in with email, so this number is not verified; the hospital will see that.'}>
          <Input id="contact_phone" type="tel" inputMode="tel" autoComplete="tel" {...register('contact_phone')} aria-invalid={!!errors.contact_phone} />
        </Field>
        <div>
          <Checkbox {...register('consent')} aria-invalid={!!errors.consent}
            label={<>I agree to share my name, age, phone number{assessmentId ? ', symptom summary' : ''} and this note with <strong>{hospitalName}</strong> so they can respond. I can withdraw this later in <Link className="text-[var(--primary)] underline" to="/care/consent">Consent settings</Link>.</>} />
          {errors.consent && <p role="alert" className="mt-1 pl-6 text-xs text-[var(--critical-ink)]">{errors.consent.message}</p>}
        </div>
        <div aria-live="polite">
          {submit.error && (
            <FormError error={submit.error} extra={extra} />
          )}
          {(errCode === 'REFERRAL_OPEN_EXISTS' || errCode === 'REFERRAL_LIMIT') && (
            <p className="mt-2 text-sm"><Link to="/care/referrals" className="font-medium text-[var(--primary)] hover:underline">View my open requests</Link></p>
          )}
        </div>
        <Button type="submit" size="lg" className="w-full sm:w-auto" loading={submit.isPending} icon={<Send className="size-4" aria-hidden />}>Send request</Button>
      </form>
    </Card>
  );
}
