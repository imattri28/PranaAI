import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { KeyRound, Mail, Smartphone } from 'lucide-react';
import { ApiError, get, post } from '@/lib/api';
import { homeFor, type OtpRequestResult, useAuth } from '@/lib/auth';
import { useDocumentTitle } from '@/lib/hooks';
import type { Session } from '@/lib/types';
import { Alert, Button, Card, Checkbox, Field, Input, Spinner } from '@/components/ui';
import { FormError, normaliseIndianMobile } from '@/features/public/_parts/forms';
import { EmergencyCallPanel } from './_parts/EmergencyCallPanel';

type Method = 'phone' | 'email';

const phoneSchema = z.object({
  target: z.string().refine((v) => normaliseIndianMobile(v) !== null, 'Enter a 10-digit Indian mobile number'),
});
const emailSchema = z.object({
  target: z.string().trim().email('Enter a valid email address').max(254),
});
type TargetValues = { target: string };

function makeCodeSchema(nameRequired: () => boolean) {
  return z.object({
    code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
    full_name: z.string().trim().max(160).refine((n) => (nameRequired() ? n.length >= 2 : n.length === 0 || n.length >= 2),
      'Enter your name (at least 2 characters)'),
    accept_terms: z.boolean().refine((v) => v, 'Please accept the terms and privacy policy to continue'),
  });
}
type CodeValues = z.infer<ReturnType<typeof makeCodeSchema>>;

const OAUTH_ERRORS: Record<string, string> = {
  OAUTH_NOT_CONFIGURED: 'Google sign-in is not set up on this server yet. Use your mobile number or email.',
  OAUTH_CANCELLED: 'Google sign-in was cancelled.',
  OAUTH_STATE_EXPIRED: 'The Google sign-in took too long. Please try again.',
  OAUTH_STATE_MISMATCH: 'The Google sign-in could not be verified. Please try again.',
  OAUTH_TOKEN_INVALID: 'The Google sign-in could not be verified. Please try again.',
  OAUTH_EXCHANGE_FAILED: 'We could not reach Google. Please try again or use your mobile number or email.',
  OAUTH_EMAIL_UNVERIFIED: 'Your Google account’s email address is not verified. Use another sign-in method.',
  STAFF_LOGIN_REQUIRED: 'This is a hospital or authority account. Use Hospital & authority sign-in instead.',
  ACCOUNT_DISABLED: 'This account is disabled.',
};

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

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="size-5" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

export default function CareLogin() {
  useDocumentTitle('Sign in');
  const { user, ready, applySession } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const from = safeFrom((location.state as { from?: unknown } | null)?.from) ?? safeFrom(params.get('from'));
  const oauthError = params.get('oauth_error');
  const [method, setMethod] = useState<Method>('phone');
  const [target, setTarget] = useState<string | null>(null);
  const [expiresIn, setExpiresIn] = useState<number | null>(null);
  const [nameRequired, setNameRequired] = useState(false);
  const nameRequiredRef = useRef(false);
  nameRequiredRef.current = nameRequired;
  const codeSchema = useMemo(() => makeCodeSchema(() => nameRequiredRef.current), []);
  const [codeConsumed, setCodeConsumed] = useState(false);
  const [delivery, setDelivery] = useState<OtpRequestResult | null>(null);
  const countdown = useCountdown();
  const providers = useQuery({
    queryKey: ['auth', 'providers'], staleTime: 10 * 60_000, retry: false,
    queryFn: () => get<{ phone: boolean; email: boolean; google: boolean }>('/auth/providers', { auth: false }),
  });

  const targetForm = useForm<TargetValues>({
    resolver: zodResolver(method === 'phone' ? phoneSchema : emailSchema), defaultValues: { target: '' },
  });
  const codeForm = useForm<CodeValues>({
    resolver: zodResolver(codeSchema),
    defaultValues: { code: '', full_name: '', accept_terms: false },
  });
  const base = method === 'phone' ? '/auth/otp' : '/auth/email';
  const field = method === 'phone' ? 'phone' : 'email';

  const send = useMutation({
    mutationFn: (t: string) => post<OtpRequestResult>(`${base}/request`, { [field]: t }, { auth: false }),
    onSuccess: (res, t) => {
      setTarget(t); setExpiresIn(res.expires_in); setCodeConsumed(false); setDelivery(res);
      countdown.start(res.resend_after);
      codeForm.setValue('code', '');
    },
    onError: (err, t) => {
      // A code was sent moments ago: move on to entering it, with the server's remaining cooldown.
      if (err instanceof ApiError && err.code === 'OTP_COOLDOWN') {
        setTarget(t);
        countdown.start(Number(err.details.retry_after) || 60);
      }
    },
  });

  const verify = useMutation({
    mutationFn: (v: CodeValues) => post<Session>(`${base}/verify`, {
      [field]: target, code: v.code, full_name: v.full_name.trim() || null, accept_terms: v.accept_terms,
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
  const reset = () => { setTarget(null); setCodeConsumed(false); setNameRequired(false); send.reset(); verify.reset(); };
  const switchMethod = (m: Method) => { if (m === method) return; reset(); setMethod(m); targetForm.reset({ target: '' }); };
  const googleHref = `/api/v1/auth/oauth/google/start?return_to=${encodeURIComponent(from ?? '/care')}`;
  const sentTo = method === 'phone' ? 'by SMS to' : 'by email to';

  return (
    <div className="mx-auto max-w-md py-4">
      {/* Calling never needs an account. */}
      <div className="mb-6">
        <EmergencyCallPanel compact={!fromEmergency} title="Emergency? Call first — you can sign in afterwards" />
      </div>
      <div className="mb-6 text-center">
        <span className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-[var(--primary-light)] text-[var(--primary-ink)]">
          {target ? <KeyRound className="size-5" aria-hidden /> : method === 'phone' ? <Smartphone className="size-5" aria-hidden /> : <Mail className="size-5" aria-hidden />}
        </span>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-main)]">{target ? 'Enter your code' : 'Sign in to Find Care'}</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          {target ? (delivery && !delivery.sent
            ? <>Enter the 6-digit code for <strong className="text-[var(--text-main)]">{target}</strong>.</>
            : <>We sent a 6-digit code {sentTo} <strong className="text-[var(--text-main)]">{target}</strong>.</>)
            : 'We send you a one-time code. No password needed.'}
        </p>
      </div>

      {oauthError && !target && (
        <div className="mb-4"><Alert tone="warning">{OAUTH_ERRORS[oauthError] ?? 'Google sign-in did not work. Please try again or use another method.'}</Alert></div>
      )}

      <Card className="p-5 sm:p-6">
        {!target ? (
          <div className="space-y-4">
            {providers.data?.google && (
              <>
                <a href={googleHref}
                  className="flex h-11 w-full items-center justify-center gap-3 rounded-[var(--radius-sm)] border border-[var(--border)] bg-white px-4 text-sm font-semibold text-[#1f1f1f] shadow-sm hover:bg-[#f8f9fa] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]">
                  <GoogleMark />Continue with Google
                </a>
                <p className="text-center text-[11px] text-[var(--text-faint)]">
                  By continuing with Google you agree to the <Link to="/terms" className="underline">Terms of use</Link> and the <Link to="/privacy" className="underline">Privacy policy</Link>. We receive only your name and verified email.
                </p>
                <div className="flex items-center gap-3 text-xs uppercase tracking-wide text-[var(--text-faint)]"><span className="h-px flex-1 bg-[var(--border)]" />or get a code<span className="h-px flex-1 bg-[var(--border)]" /></div>
              </>
            )}
            <div role="tablist" aria-label="Where should we send the code?" className="grid grid-cols-2 gap-1 rounded-[var(--radius-sm)] bg-[var(--bg-card-subtle)] p-1">
              {(['phone', 'email'] as const).map((m) => (
                <button key={m} type="button" role="tab" aria-selected={method === m} onClick={() => switchMethod(m)}
                  className={clsx('flex items-center justify-center gap-1.5 rounded-[var(--radius-sm)] py-2 text-sm font-medium',
                    method === m ? 'bg-[var(--bg-card)] text-[var(--text-main)] shadow-sm' : 'text-[var(--text-muted)]')}>
                  {m === 'phone' ? <><Smartphone className="size-4" aria-hidden />Mobile</> : <><Mail className="size-4" aria-hidden />Email</>}
                </button>
              ))}
            </div>
            <form noValidate className="space-y-4" onSubmit={targetForm.handleSubmit((v) => send.mutate(
              method === 'phone' ? normaliseIndianMobile(v.target)! : v.target.trim().toLowerCase()))}>
              {method === 'phone' ? (
                <Field label="Mobile number" htmlFor="phone" required error={targetForm.formState.errors.target?.message} hint="Indian mobile numbers only, e.g. 98765 43210.">
                  <div className="flex">
                    <span className="inline-flex items-center rounded-l-[var(--radius-sm)] border border-r-0 border-[var(--border)] bg-[var(--bg-card-subtle)] px-3 text-sm text-[var(--text-muted)]">+91</span>
                    <Input id="phone" type="tel" inputMode="numeric" autoComplete="tel-national" className="rounded-l-none" autoFocus
                      aria-invalid={!!targetForm.formState.errors.target} {...targetForm.register('target')} />
                  </div>
                </Field>
              ) : (
                <Field label="Email address" htmlFor="email" required error={targetForm.formState.errors.target?.message}
                  hint="Hospitals will still need a phone number to call you; you can add it when you send a request.">
                  <Input id="email" type="email" inputMode="email" autoComplete="email" autoFocus
                    aria-invalid={!!targetForm.formState.errors.target} {...targetForm.register('target')} />
                </Field>
              )}
              <div aria-live="polite">{send.error && !(send.error instanceof ApiError && send.error.code === 'OTP_COOLDOWN') && <FormError error={send.error} />}</div>
              <Button type="submit" size="lg" className="w-full" loading={send.isPending}>Send code</Button>
            </form>
          </div>
        ) : (
          <form noValidate className="space-y-4" onSubmit={codeForm.handleSubmit((v) => verify.mutate(v))}>
            {delivery && !delivery.sent && (
              <Alert tone="warning" title={`Development mode: no ${method === 'phone' ? 'SMS' : 'email'} was sent`}>
                This server has no {method === 'phone' ? 'SMS gateway' : 'email server'} configured.{' '}
                {delivery.dev_code
                  ? <>Your code is <strong className="font-mono text-base tracking-widest">{delivery.dev_code}</strong>.</>
                  : <>The code was written to the API server log. Set OTP_DEV_ECHO=true to show it here.</>}
              </Alert>
            )}
            {codeConsumed ? (
              <Alert tone="warning" title="Request a new code">
                {nameRequired ? 'This looks like your first sign-in. Enter your name and accept the terms, then request a new code.' : 'That code can no longer be used. Request a new one below.'}
              </Alert>
            ) : (
              <Field label="6-digit code" htmlFor="code" required error={codeForm.formState.errors.code?.message}
                hint={expiresIn ? `The code expires in ${Math.round(expiresIn / 60)} minutes.${method === 'email' ? ' Check your spam folder if it has not arrived.' : ''}` : undefined}>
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
              <button type="button" className="font-medium text-[var(--text-muted)] hover:text-[var(--text-main)]" onClick={reset}>
                {method === 'phone' ? 'Change number' : 'Change email'}
              </button>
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
                    send.mutate(target);
                  }}>Send a new code</Button>
              )}
            </div>
            {send.error && !(send.error instanceof ApiError && send.error.code === 'OTP_COOLDOWN') && <FormError error={send.error} />}
          </form>
        )}
      </Card>

      <p className="mt-6 text-center text-xs text-[var(--text-faint)]">
        Hospital or health authority? <Link to="/sign-in" className="font-medium text-[var(--primary)] hover:underline">Hospital &amp; authority sign in</Link>
      </p>
    </div>
  );
}
