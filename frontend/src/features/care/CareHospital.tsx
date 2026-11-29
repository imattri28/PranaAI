import { useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Building2, LogIn, Send } from 'lucide-react';
import { ApiError, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDocumentTitle } from '@/lib/hooks';
import type { Referral } from '@/lib/types';
import { Alert, Button, Card, CardHeader, Checkbox, EmptyState, ErrorState, Field, Input, Select, Spinner, Textarea } from '@/components/ui';
import { btn } from '@/features/public/_parts/content';
import { FormError, normaliseIndianMobile, serverFieldErrors } from '@/features/public/_parts/forms';
import { AvailabilitySection, HospitalHeader, RosterSection, ServicesSection, useHospital } from '@/features/public/_parts/hospital';
import { useRuleset } from './_parts/ruleset';

const schema = z.object({
  need: z.string().max(40),
  urgency: z.enum(['ROUTINE', 'URGENT', 'EMERGENCY']),
  note: z.string().max(1000, 'Please keep the note under 1000 characters'),
  contact_phone: z.string().refine((v) => !v.trim() || normaliseIndianMobile(v) !== null, 'Enter a 10-digit Indian mobile number'),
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
      <AvailabilitySection hospitalId={h.id} />
      <div ref={formRef} id="request" className="scroll-mt-20">
        <RequestCard hospitalId={h.id} hospitalName={h.name} initialNeed={params.get('need') ?? ''} />
      </div>
      <ServicesSection services={h.services} />
      <RosterSection hospitalId={h.id} />
    </div>
  );
}

function RequestCard({ hospitalId, hospitalName, initialNeed }: { hospitalId: string; hospitalName: string; initialNeed: string }) {
  const { user, ready, hasRole } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const ruleset = useRuleset();
  const needs = ruleset.data?.needs ?? [];

  const { register, handleSubmit, watch, setValue, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { need: initialNeed, urgency: 'ROUTINE', note: '', contact_phone: '', consent: false },
  });
  const need = watch('need');
  const urgency = watch('urgency');

  // Default urgency follows the chosen need; the patient can still change it.
  useEffect(() => {
    const n = needs.find((x) => x.code === need);
    if (n && (n.urgency === 'ROUTINE' || n.urgency === 'URGENT' || n.urgency === 'EMERGENCY')) setValue('urgency', n.urgency);
  }, [need, needs, setValue]);

  const submit = useMutation({
    mutationFn: (v: FormValues) => post<Referral>('/referrals', {
      hospital_id: hospitalId,
      need_code: v.need || null,
      urgency: v.urgency,
      patient_note: v.note.trim() || null,
      contact_phone: v.contact_phone.trim() ? normaliseIndianMobile(v.contact_phone) : null,
      share_consent: v.consent,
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
      <form className="space-y-4 p-5" onSubmit={handleSubmit((v) => submit.mutate(v))} noValidate>
        {notice}
        <Field label="What do you need?" htmlFor="need" hint="Helps the hospital check the right beds, equipment and specialist.">
          <Select id="need" {...register('need')} disabled={ruleset.isPending}>
            <option value="">Not specified</option>
            {needs.map((n) => <option key={n.code} value={n.code}>{n.label}</option>)}
          </Select>
        </Field>
        <Field label="How urgent is it?" htmlFor="urgency" required>
          <Select id="urgency" {...register('urgency')}>
            <option value="ROUTINE">Routine — in the next few days</option>
            <option value="URGENT">Urgent — today</option>
            <option value="EMERGENCY">Emergency — right now</option>
          </Select>
        </Field>
        {urgency === 'EMERGENCY' && (
          <Alert tone="danger" title="Call 112 or 108 now">
            Do not wait for the hospital to reply. <a className="font-bold underline" href="tel:112">Call 112</a> or <a className="font-bold underline" href="tel:108">108</a>. Emergency requests expire after 30 minutes.
          </Alert>
        )}
        <Field label="Note for the hospital (optional)" htmlFor="note" error={errors.note?.message}
          hint="Briefly describe the problem. Do not include information you do not want the hospital to see.">
          <Textarea id="note" rows={3} maxLength={1000} {...register('note')} />
        </Field>
        <Field label="Phone number the hospital should call (optional)" htmlFor="contact_phone" error={errors.contact_phone?.message}
          hint={user.phone ? `Leave blank to use ${user.phone}.` : 'Leave blank to use your sign-in number.'}>
          <Input id="contact_phone" type="tel" inputMode="tel" autoComplete="tel" {...register('contact_phone')} aria-invalid={!!errors.contact_phone} />
        </Field>
        <div>
          <Checkbox {...register('consent')} aria-invalid={!!errors.consent}
            label={<>I agree to share my name, phone number and this note with <strong>{hospitalName}</strong> so they can respond. I can withdraw this later in <Link className="text-[var(--primary)] underline" to="/care/consent">Consent settings</Link>.</>} />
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
