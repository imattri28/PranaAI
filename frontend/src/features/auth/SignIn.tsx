import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation } from '@tanstack/react-query';
import { Building2, KeyRound, LockKeyhole, ShieldCheck } from 'lucide-react';
import { ApiError, get, post } from '@/lib/api';
import { homeFor, ORG_SIGN_IN, PLATFORM_SIGN_IN, useAuth } from '@/lib/auth';
import { useDocumentTitle } from '@/lib/hooks';
import type { Role, Session } from '@/lib/types';
import { Alert, Button, Card, Field, Input, Spinner } from '@/components/ui';
import { FormError } from '@/features/public/_parts/forms';

const loginSchema = z.object({
  email: z.string().trim().email('Enter your work email address'),
  password: z.string().min(1, 'Enter your password').max(128),
});
const mfaSchema = z.object({ code: z.string().trim().regex(/^\d{6,8}$/, 'Enter the 6-digit code from your authenticator app') });
type LoginValues = z.infer<typeof loginSchema>;
type MfaValues = z.infer<typeof mfaSchema>;
type LoginResponse = Session | { mfa_required: true; mfa_token: string };
type Portal = 'organisation' | 'platform';

const PRIVILEGED: Role[] = ['HOSPITAL_ADMIN', 'HOSPITAL_STAFF', 'DISTRICT_AUTHORITY', 'STATE_AUTHORITY', 'PLATFORM_ADMIN'];

const COPY: Record<Portal, { title: string; subtitle: string; doc: string }> = {
  organisation: {
    title: 'Hospital & authority sign in',
    subtitle: 'For hospital administrators and staff, and district and state health authorities.',
    doc: 'Hospital & authority sign in',
  },
  platform: {
    title: 'Platform administration',
    subtitle: 'Restricted to Prana AI platform operators. Every sign-in is audited and needs an authenticator code.',
    doc: 'Platform administration sign in',
  },
};

function safeFrom(from: unknown): string | null {
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//')
    && from !== ORG_SIGN_IN && from !== PLATFORM_SIGN_IN && from !== '/login' ? from : null;
}

/** One component, two entry points: /sign-in (organisations) and /platform-admin/login (operators). */
export default function SignIn() {
  const location = useLocation();
  const portal: Portal = location.pathname.startsWith('/platform-admin') ? 'platform' : 'organisation';
  const copy = COPY[portal];
  useDocumentTitle(copy.doc);
  const { user, ready, applySession } = useAuth();
  const navigate = useNavigate();
  const state = location.state as { from?: unknown; notice?: string } | null;
  const from = safeFrom(state?.from);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);

  const loginForm = useForm<LoginValues>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });
  const mfaForm = useForm<MfaValues>({ resolver: zodResolver(mfaSchema), defaultValues: { code: '' } });

  /** After sign-in: privileged accounts without MFA may be blocked by the server until they enrol. */
  const finish = async (s: Session) => {
    setFinishing(true);
    applySession(s);
    const privileged = s.user.roles.some((r) => PRIVILEGED.includes(r.role));
    if (privileged && !s.mfa_verified) {
      try {
        await get('/notifications?limit=1');
      } catch (e) {
        if (e instanceof ApiError && e.code === 'MFA_REQUIRED') {
          navigate('/account/security', { replace: true, state: { mfaRequired: true, from } });
          return;
        }
      }
    }
    navigate(from ?? homeFor(s.user), { replace: true });
  };

  const login = useMutation({
    mutationFn: (v: LoginValues) => post<LoginResponse>('/auth/login', { email: v.email.trim(), password: v.password, portal }, { auth: false }),
    onSuccess: async (res) => {
      if ('mfa_required' in res) { setMfaToken(res.mfa_token); return; }
      await finish(res);
    },
  });
  const verify = useMutation({
    mutationFn: (v: MfaValues) => post<Session>('/auth/mfa/verify', { mfa_token: mfaToken, code: v.code.trim() }, { auth: false }),
    onSuccess: finish,
    onError: (err) => {
      if (err instanceof ApiError && err.status === 401) {
        // The challenge expired: start again.
        setMfaToken(null);
        loginForm.setValue('password', '');
      }
    },
  });

  if (!ready) return <Spinner label="Checking your sign-in" />;
  if (user && !finishing) return <Navigate to={from ?? homeFor(user)} replace />;

  const wrongPortal = login.error instanceof ApiError ? login.error.code : null;

  return (
    <div className="mx-auto flex max-w-md flex-col px-4 py-12 sm:py-16">
      <div className="mb-6 text-center">
        <span className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-[var(--primary-light)] text-[var(--primary-ink)]">
          {mfaToken ? <ShieldCheck className="size-5" aria-hidden /> : portal === 'platform' ? <LockKeyhole className="size-5" aria-hidden /> : <Building2 className="size-5" aria-hidden />}
        </span>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-main)]">{mfaToken ? 'Two-step verification' : copy.title}</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">{mfaToken ? 'Enter the code shown in your authenticator app.' : copy.subtitle}</p>
      </div>

      {state?.notice && <div className="mb-4"><Alert tone="success">{state.notice}</Alert></div>}

      <Card className="p-5 sm:p-6">
        {!mfaToken ? (
          <form noValidate className="space-y-4" onSubmit={loginForm.handleSubmit((v) => login.mutate(v))}>
            <Field label="Work email" htmlFor="email" required error={loginForm.formState.errors.email?.message}>
              <Input id="email" type="email" autoComplete="username" autoFocus aria-invalid={!!loginForm.formState.errors.email} {...loginForm.register('email')} />
            </Field>
            <Field label="Password" htmlFor="password" required error={loginForm.formState.errors.password?.message}>
              <Input id="password" type="password" autoComplete="current-password" aria-invalid={!!loginForm.formState.errors.password} {...loginForm.register('password')} />
            </Field>
            <div aria-live="polite">
              {login.error && <FormError error={login.error} />}
              {/* Only someone who has just proved the password sees where the other page is. */}
              {wrongPortal === 'USE_PLATFORM_SIGN_IN' && <p className="mt-2 text-sm"><Link to={PLATFORM_SIGN_IN} className="font-medium text-[var(--primary)] hover:underline">Go to platform administration sign in</Link></p>}
              {wrongPortal === 'USE_ORGANISATION_SIGN_IN' && <p className="mt-2 text-sm"><Link to={ORG_SIGN_IN} className="font-medium text-[var(--primary)] hover:underline">Go to Hospital &amp; authority sign in</Link></p>}
            </div>
            <Button type="submit" size="lg" className="w-full" loading={login.isPending || finishing}>Sign in</Button>
          </form>
        ) : (
          <form noValidate className="space-y-4" onSubmit={mfaForm.handleSubmit((v) => verify.mutate(v))}>
            <Field label="Authentication code" htmlFor="code" required error={mfaForm.formState.errors.code?.message}>
              <Input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} autoFocus
                className="text-center text-lg tracking-[0.4em]" aria-invalid={!!mfaForm.formState.errors.code} {...mfaForm.register('code')} />
            </Field>
            <div aria-live="polite">
              {verify.error && <FormError error={verify.error} />}
              {verify.error instanceof ApiError && verify.error.status === 401 && <p className="mt-2 text-sm text-[var(--text-muted)]">Please sign in again.</p>}
            </div>
            <Button type="submit" size="lg" className="w-full" loading={verify.isPending || finishing} icon={<KeyRound className="size-4" aria-hidden />}>Verify</Button>
            <button type="button" className="w-full text-center text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-main)]"
              onClick={() => { setMfaToken(null); verify.reset(); mfaForm.reset(); }}>Use a different account</button>
          </form>
        )}
      </Card>

      <div className="mt-6 space-y-2 text-center text-sm text-[var(--text-muted)]">
        {portal === 'organisation' ? (
          <>
            <p>Accounts are created by invitation only. Forgot your password or lost your authenticator? Ask your hospital administrator, or the Prana AI operations team, to send you a new invitation.</p>
            <p>New hospital? <Link to="/register-hospital" className="font-medium text-[var(--primary)] hover:underline">Register your hospital</Link></p>
            <p>Looking for care? <Link to="/care/login" className="font-medium text-[var(--primary)] hover:underline">Patients sign in with a mobile number</Link></p>
          </>
        ) : (
          <p>Operator accounts are created with the server command <code className="rounded bg-[var(--bg-card-subtle)] px-1">python -m prana.cli create-admin</code>. There is no public registration.</p>
        )}
      </div>
    </div>
  );
}
