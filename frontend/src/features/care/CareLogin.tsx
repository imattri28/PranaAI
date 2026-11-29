import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation } from '@tanstack/react-query';
import { KeyRound, Smartphone } from 'lucide-react';
import { ApiError, post } from '@/lib/api';
import { homeFor, type OtpRequestResult, requestOtp, useAuth } from '@/lib/auth';
import { useDocumentTitle } from '@/lib/hooks';
import type { Session } from '@/lib/types';
import { Alert, Button, Card, Checkbox, Field, Input, Spinner } from '@/components/ui';
import { FormError, normaliseIndianMobile } from '@/features/public/_parts/forms';
import { EmergencyCallPanel } from './_parts/EmergencyCallPanel';

const phoneSchema = z.object({
  phone: z.string().refine((v) => normaliseIndianMobile(v) !== null, 'Enter a 10-digit Indian mobile number'),
});
type PhoneValues = z.infer<typeof phoneSchema>;

function makeCodeSchema(nameRequired: () => boolean) {
  return z.object({
    code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
    full_name: z.string().trim().max(160).refine((n) => (nameRequired() ? n.length >= 2 : n.length === 0 || n.length >= 2),
      'Enter your name (at least 2 characters)'),
    accept_terms: z.boolean().refine((v) => v, 'Please accept the terms and privacy policy to continue'),
  });
}
type CodeValues = z.infer<ReturnType<typeof makeCodeSchema>>;

/** Only allow in-app destinations (never an absolute URL from history state). */
function safeFrom(from: unknown): string | null {
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/care/login') ? from : null;
}

function useCountdown() {
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return { seconds: Math.max(0, Math.ceil((until - now) / 1000)), start: (s: number) => { setNow(Date.now()); setUntil(Date.now() + s * 1000); } };
}

export default function CareLogin() {
  useDocumentTitle('Sign in');
  const { user, ready, applySession } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const from = safeFrom((location.state as { from?: unknown } | null)?.from);
  const [phone, setPhone] = useState<string | null>(null);
  const [expiresIn, setExpiresIn] = useState<number | null>(null);
  const [nameRequired, setNameRequired] = useState(false);
  const nameRequiredRef = useRef(false);
  nameRequiredRef.current = nameRequired;
  const codeSchema = useMemo(() => makeCodeSchema(() => nameRequiredRef.current), []);
  const [codeConsumed, setCodeConsumed] = useState(false);
  const [delivery, setDelivery] = useState<OtpRequestResult | null>(null);
  const countdown = useCountdown();

  const phoneForm = useForm<PhoneValues>({ resolver: zodResolver(phoneSchema), defaultValues: { phone: '' } });
  const codeForm = useForm<CodeValues>({
    resolver: zodResolver(codeSchema),
    defaultValues: { code: '', full_name: '', accept_terms: false },
  });

  const send = useMutation({
    mutationFn: (p: string) => requestOtp(p),
    onSuccess: (res, p) => {
      setPhone(p); setExpiresIn(res.expires_in); setCodeConsumed(false); setDelivery(res);
      countdown.start(res.resend_after);
      codeForm.setValue('code', '');
    },
    onError: (err, p) => {
      // A code was sent moments ago: move on to entering it, with the server's remaining cooldown.
      if (err instanceof ApiError && err.code === 'OTP_COOLDOWN') {
        setPhone(p);
        countdown.start(Number(err.details.retry_after) || 60);
      }
    },
  });

  const verify = useMutation({
    mutationFn: (v: CodeValues) => post<Session>('/auth/otp/verify', {
      phone, code: v.code, full_name: v.full_name.trim() || null, accept_terms: v.accept_terms,
    }, { auth: false }),
    onSuccess: (s) => {
      applySession(s);
      navigate(from ?? (s.user.roles.some((r) => r.role === 'PATIENT') ? '/care' : homeFor(s.user)), { replace: true });
    },
    onError: (err) => {
      if (!(err instanceof ApiError)) return;
      if (err.code === 'NAME_REQUIRED' || err.code === 'TERMS_REQUIRED') {
        // The server consumed the code; a new one is needed once the details are filled in.
        setNameRequired(true);
        setCodeConsumed(true);
        codeForm.setValue('code', '');
      } else if (err.code === 'OTP_EXPIRED' || err.code === 'OTP_ATTEMPTS_EXCEEDED') {
        setCodeConsumed(true);
        codeForm.setValue('code', '');
      } else if (err.code === 'OTP_INVALID') {
        const left = Number(err.details.attempts_left);
        codeForm.setError('code', { type: 'server', message: Number.isFinite(left) ? `Incorrect code. ${left} ${left === 1 ? 'attempt' : 'attempts'} left.` : 'Incorrect code.' });
      }
    },
  });

  if (!ready) return <Spinner label="Checking your sign-in" />;
  if (user) return <Navigate to={from ?? homeFor(user)} replace />;

  const verifyError = verify.error instanceof ApiError && verify.error.code === 'OTP_INVALID' ? null : verify.error;

  const fromEmergency = !!from && from.includes('mode=emergency');
  return (
    <div className="mx-auto max-w-md py-4">
      {/* Calling never needs an account. */}
      <div className="mb-6">
        <EmergencyCallPanel compact={!fromEmergency} title="Emergency? Call first — you can sign in afterwards" />
      </div>
      <div className="mb-6 text-center">
        <span className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-[var(--primary-light)] text-[var(--primary-ink)]">
          {phone ? <KeyRound className="size-5" aria-hidden /> : <Smartphone className="size-5" aria-hidden />}
        </span>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-main)]">{phone ? 'Enter your code' : 'Sign in with your mobile'}</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          {phone ? (delivery && !delivery.sent
            ? <>Enter the 6-digit code for <strong className="text-[var(--text-main)]">{phone}</strong>.</>
            : <>We sent a 6-digit code by SMS to <strong className="text-[var(--text-main)]">{phone}</strong>.</>)
            : 'We will send a one-time code by SMS. No password needed.'}
        </p>
      </div>

      <Card className="p-5 sm:p-6">
        {!phone ? (
          <form noValidate className="space-y-4" onSubmit={phoneForm.handleSubmit((v) => send.mutate(normaliseIndianMobile(v.phone)!))}>
            <Field label="Mobile number" htmlFor="phone" required error={phoneForm.formState.errors.phone?.message} hint="Indian mobile numbers only, e.g. 98765 43210.">
              <div className="flex">
                <span className="inline-flex items-center rounded-l-[var(--radius-sm)] border border-r-0 border-[var(--border)] bg-[var(--bg-card-subtle)] px-3 text-sm text-[var(--text-muted)]">+91</span>
                <Input id="phone" type="tel" inputMode="numeric" autoComplete="tel-national" className="rounded-l-none" autoFocus
                  aria-invalid={!!phoneForm.formState.errors.phone} {...phoneForm.register('phone')} />
              </div>
            </Field>
            <div aria-live="polite">{send.error && !(send.error instanceof ApiError && send.error.code === 'OTP_COOLDOWN') && <FormError error={send.error} />}</div>
            <Button type="submit" size="lg" className="w-full" loading={send.isPending}>Send code</Button>
          </form>
        ) : (
          <form noValidate className="space-y-4" onSubmit={codeForm.handleSubmit((v) => verify.mutate(v))}>
            {delivery && !delivery.sent && (
              <Alert tone="warning" title="Development mode: no SMS was sent">
                This server has no SMS gateway configured (OTP_PROVIDER=console).{' '}
                {delivery.dev_code
                  ? <>Your code is <strong className="font-mono text-base tracking-widest">{delivery.dev_code}</strong>.</>
                  : <>The code was written to the API server log. Set OTP_DEV_ECHO=true to show it here, or configure MSG91 for real SMS.</>}
              </Alert>
            )}
            {codeConsumed ? (
              <Alert tone="warning" title="Request a new code">
                {nameRequired ? 'This looks like your first sign-in. Enter your name and accept the terms, then request a new code.' : 'That code can no longer be used. Request a new one below.'}
              </Alert>
            ) : (
              <Field label="6-digit code" htmlFor="code" required error={codeForm.formState.errors.code?.message}
                hint={expiresIn ? `The code expires in ${Math.round(expiresIn / 60)} minutes.` : undefined}>
                <Input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus
                  className="text-center text-lg tracking-[0.5em]" aria-invalid={!!codeForm.formState.errors.code} {...codeForm.register('code')} />
              </Field>
            )}

            <fieldset className="space-y-3 rounded-[var(--radius-sm)] border border-[var(--border)] p-3.5">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-[var(--text-faint)]">{nameRequired ? 'Create your account' : 'First time here?'}</legend>
              <Field label="Your name" htmlFor="full_name" required={nameRequired} error={codeForm.formState.errors.full_name?.message}
                hint={nameRequired ? 'Shown to a hospital only when you choose to send it a request.' : 'Needed only the first time you sign in.'}>
                <Input id="full_name" autoComplete="name" aria-invalid={!!codeForm.formState.errors.full_name} {...codeForm.register('full_name')} />
              </Field>
              <div>
                <Checkbox {...codeForm.register('accept_terms')} aria-invalid={!!codeForm.formState.errors.accept_terms}
                  label={<>I agree to the <Link to="/terms" target="_blank" rel="noopener" className="text-[var(--primary)] underline">Terms of use</Link> and the <Link to="/privacy" target="_blank" rel="noopener" className="text-[var(--primary)] underline">Privacy policy</Link>.</>} />
                {codeForm.formState.errors.accept_terms && <p role="alert" className="mt-1 pl-6 text-xs text-[var(--critical-ink)]">{codeForm.formState.errors.accept_terms.message}</p>}
              </div>
            </fieldset>

            <div aria-live="polite">{verifyError && !codeConsumed && <FormError error={verifyError} />}</div>

            {!codeConsumed && <Button type="submit" size="lg" className="w-full" loading={verify.isPending}>Verify and sign in</Button>}

            <div className="flex flex-wrap items-center justify-between gap-2 text-sm" aria-live="polite">
              <button type="button" className="font-medium text-[var(--text-muted)] hover:text-[var(--text-main)]"
                onClick={() => { setPhone(null); setCodeConsumed(false); send.reset(); verify.reset(); }}>Change number</button>
              {countdown.seconds > 0 ? (
                <span className="text-[var(--text-faint)]">Resend code in {countdown.seconds}s</span>
              ) : (
                <Button type="button" variant={codeConsumed ? 'primary' : 'ghost'} size="sm" loading={send.isPending}
                  onClick={async () => {
                    if (codeConsumed && nameRequired) {
                      const ok = await codeForm.trigger(['full_name', 'accept_terms']);
                      if (!ok) return;
                    }
                    verify.reset();
                    send.mutate(phone);
                  }}>Send a new code</Button>
              )}
            </div>
            {send.error && !(send.error instanceof ApiError && send.error.code === 'OTP_COOLDOWN') && <FormError error={send.error} />}
          </form>
        )}
      </Card>

      <p className="mt-6 text-center text-xs text-[var(--text-faint)]">
        In an emergency, do not sign in — call <a href="tel:112" className="font-semibold text-[var(--critical-ink)] underline">112</a> or <a href="tel:108" className="font-semibold text-[var(--critical-ink)] underline">108</a>.
        <br />Hospital or health authority? <Link to="/sign-in" className="font-medium text-[var(--primary)] hover:underline">Hospital &amp; authority sign in</Link>
      </p>
    </div>
  );
}
