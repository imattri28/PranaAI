import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Copy, KeyRound, LogOut, ShieldCheck, Smartphone } from 'lucide-react';
import { ApiError, post } from '@/lib/api';
import { homeFor, signInPathFor, useAuth } from '@/lib/auth';
import { useDocumentTitle } from '@/lib/hooks';
import type { Session } from '@/lib/types';
import { Alert, Badge, Button, Card, CardHeader, Dialog, Field, Input, PageHeader } from '@/components/ui';
import { FormError, PasswordStrength, passwordProblems } from '@/features/public/_parts/forms';

interface Enrolment { secret: string; otpauth_uri: string }

const codeSchema = z.object({ code: z.string().trim().regex(/^\d{6,8}$/, 'Enter the 6-digit code from your app') });
const pwSchema = z.object({
  current_password: z.string().min(1, 'Enter your current password'),
  new_password: z.string().refine((v) => passwordProblems(v).ok, 'Choose a password that meets all the rules below'),
  confirm: z.string(),
}).refine((v) => v.new_password === v.confirm, { path: ['confirm'], message: 'The passwords do not match' })
  .refine((v) => v.new_password !== v.current_password, { path: ['new_password'], message: 'Choose a different password from your current one' });

export default function AccountSecurity() {
  useDocumentTitle('Account security');
  const { user } = useAuth();
  const location = useLocation();
  const state = location.state as { mfaRequired?: boolean; from?: string } | null;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader eyebrow="Account" title="Account security" description={user ? `Signed in as ${user.full_name}${user.email ? ` (${user.email})` : ''}.` : undefined} />
      {state?.mfaRequired && !user?.mfa_enabled && (
        <Alert tone="warning" title="Set up two-step verification to continue">
          Your account has access to hospital or public-health data, so it must be protected with an authenticator app before you can use the portal.
        </Alert>
      )}
      <MfaCard from={state?.from} />
      <PasswordCard />
      <SessionsCard />
    </div>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
    setTimeout(() => setCopied('idle'), 2500);
  };
  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" size="sm" variant="secondary" onClick={copy} icon={<Copy className="size-4" aria-hidden />} aria-label={`Copy ${label}`}>Copy</Button>
      <span aria-live="polite" className="text-xs text-[var(--text-faint)]">{copied === 'ok' ? 'Copied' : copied === 'fail' ? 'Copy failed — select the text instead' : ''}</span>
    </span>
  );
}

function MfaCard({ from }: { from?: string }) {
  const { user, applySession, reloadUser } = useAuth();
  const navigate = useNavigate();
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [done, setDone] = useState(false);
  const form = useForm<z.infer<typeof codeSchema>>({ resolver: zodResolver(codeSchema), defaultValues: { code: '' } });

  const setup = useMutation({
    mutationFn: () => post<Enrolment>('/auth/mfa/setup'),
    onSuccess: setEnrolment,
    onError: (err) => { if (err instanceof ApiError && err.code === 'MFA_ALREADY_ENABLED') reloadUser().catch(() => undefined); },
  });
  const activate = useMutation({
    mutationFn: (v: { code: string }) => post<Session>('/auth/mfa/activate', { code: v.code.trim() }),
    onSuccess: (s) => { applySession(s); setEnrolment(null); setDone(true); form.reset(); },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'MFA_CODE_INVALID') form.setError('code', { type: 'server', message: 'That code is not correct. Check the time on your phone is set automatically, then try the newest code.' });
    },
  });
  const grouped = enrolment?.secret.replace(/(.{4})/g, '$1 ').trim();
  const safeFrom = from && from.startsWith('/') && !from.startsWith('//') ? from : null;

  return (
    <Card>
      <CardHeader title="Two-step verification"
        subtitle="A 6-digit code from an authenticator app (for example Google Authenticator, Microsoft Authenticator or FreeOTP) is needed each time you sign in."
        actions={user?.mfa_enabled ? <Badge tone="success" icon={<CheckCircle2 className="size-3.5" aria-hidden />}>On</Badge> : <Badge tone="warning">Off</Badge>} />
      <div className="space-y-4 p-5" aria-live="polite">
        {done && (
          <Alert tone="success" title="Two-step verification is on"
            action={<Button size="sm" onClick={() => navigate(safeFrom ?? homeFor(user), { replace: true })}>Continue</Button>}>
            You will be asked for a code from your app each time you sign in.
          </Alert>
        )}
        {user?.mfa_enabled && !done && (
          <p className="text-sm text-[var(--text-muted)]">Your account is protected. If you lose access to your authenticator app, ask your hospital administrator or the Prana AI operations team to reset your account.</p>
        )}
        {!user?.mfa_enabled && !enrolment && (
          <>
            <p className="text-sm text-[var(--text-muted)]">Install an authenticator app on your phone, then start set-up.</p>
            {setup.error && <FormError error={setup.error} />}
            <Button onClick={() => setup.mutate()} loading={setup.isPending} icon={<Smartphone className="size-4" aria-hidden />}>Set up authenticator app</Button>
          </>
        )}
        {enrolment && (
          <ol className="space-y-5 text-sm">
            <li>
              <p className="font-medium text-[var(--text-main)]">1. Add Prana AI to your authenticator app</p>
              <p className="mt-1 text-[var(--text-muted)]">In the app choose “Enter a setup key” (or similar) and type this key. Choose “time-based” if asked.</p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <code className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-card-subtle)] px-3 py-2 font-mono text-base tracking-wider text-[var(--text-main)] break-all">{grouped}</code>
                <CopyButton value={enrolment.secret} label="setup key" />
              </div>
              <details className="mt-3">
                <summary className="cursor-pointer font-medium text-[var(--primary)]">Using a password manager? Copy the full set-up link</summary>
                <div className="mt-2 space-y-2">
                  <p className="break-all rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-card-subtle)] p-2 font-mono text-xs text-[var(--text-muted)]">{enrolment.otpauth_uri}</p>
                  <CopyButton value={enrolment.otpauth_uri} label="set-up link" />
                </div>
              </details>
              <p className="mt-2 text-xs text-[var(--text-faint)]">Keep this key private. Anyone with it can generate your codes.</p>
            </li>
            <li>
              <p className="font-medium text-[var(--text-main)]">2. Enter the code the app shows</p>
              <form noValidate className="mt-2 flex flex-wrap items-start gap-2" onSubmit={form.handleSubmit((v) => activate.mutate(v))}>
                <div className="w-44">
                  <Field label="6-digit code" htmlFor="totp" error={form.formState.errors.code?.message}>
                    <Input id="totp" inputMode="numeric" autoComplete="one-time-code" maxLength={8} className="text-center tracking-[0.3em]"
                      aria-invalid={!!form.formState.errors.code} {...form.register('code')} />
                  </Field>
                </div>
                <Button type="submit" className="mt-7" loading={activate.isPending} icon={<ShieldCheck className="size-4" aria-hidden />}>Turn on</Button>
              </form>
              {activate.error && !(activate.error instanceof ApiError && activate.error.code === 'MFA_CODE_INVALID') && <div className="mt-2"><FormError error={activate.error} /></div>}
            </li>
          </ol>
        )}
      </div>
    </Card>
  );
}

function PasswordCard() {
  const { logout, user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const form = useForm<z.infer<typeof pwSchema>>({ resolver: zodResolver(pwSchema), defaultValues: { current_password: '', new_password: '', confirm: '' } });
  const pw = form.watch('new_password');
  const change = useMutation({
    mutationFn: (v: z.infer<typeof pwSchema>) => post<null>('/auth/password', { current_password: v.current_password, new_password: v.new_password }),
    onSuccess: async () => {
      // The server revokes every session on password change: sign out locally and ask for the new password.
      await logout();
      qc.clear();
      navigate(signInPathFor(user), { replace: true, state: { notice: 'Your password has been changed. Please sign in again with your new password.' } });
    },
    onError: (err) => {
      if (!(err instanceof ApiError)) return;
      if (err.code === 'INVALID_CREDENTIALS') form.setError('current_password', { type: 'server', message: err.message });
      if (err.code === 'PASSWORD_WEAK') form.setError('new_password', { type: 'server', message: err.message });
    },
  });
  const handled = change.error instanceof ApiError && ['INVALID_CREDENTIALS', 'PASSWORD_WEAK'].includes(change.error.code);
  const e = form.formState.errors;
  return (
    <Card>
      <CardHeader title="Change password" subtitle="Changing your password signs you out on every device." />
      <form noValidate className="space-y-4 p-5" onSubmit={form.handleSubmit((v) => change.mutate(v))}>
        <Field label="Current password" htmlFor="cur" required error={e.current_password?.message}>
          <Input id="cur" type="password" autoComplete="current-password" aria-invalid={!!e.current_password} {...form.register('current_password')} />
        </Field>
        <Field label="New password" htmlFor="new" required error={e.new_password?.message}>
          <Input id="new" type="password" autoComplete="new-password" aria-invalid={!!e.new_password} {...form.register('new_password')} />
        </Field>
        <PasswordStrength value={pw} />
        <Field label="Confirm new password" htmlFor="confirm" required error={e.confirm?.message}>
          <Input id="confirm" type="password" autoComplete="new-password" aria-invalid={!!e.confirm} {...form.register('confirm')} />
        </Field>
        <div aria-live="polite">{change.error && !handled && <FormError error={change.error} />}</div>
        <Button type="submit" loading={change.isPending} icon={<KeyRound className="size-4" aria-hidden />}>Change password</Button>
      </form>
    </Card>
  );
}

function SessionsCard() {
  const { logout, user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const signOutEverywhere = async () => {
    setBusy(true);
    await logout(true);
    qc.clear();
    navigate(signInPathFor(user), { replace: true, state: { notice: 'You have been signed out on all devices.' } });
  };
  return (
    <Card>
      <CardHeader title="Signed-in devices" subtitle="If you used a shared computer or think someone else has your password, sign out everywhere." />
      <div className="p-5">
        <Button variant="danger" onClick={() => setOpen(true)} icon={<LogOut className="size-4" aria-hidden />}>Sign out on all devices</Button>
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title="Sign out on all devices?"
        footer={<>
          <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="danger" loading={busy} onClick={signOutEverywhere}>Sign out everywhere</Button>
        </>}>
        <p className="text-sm text-[var(--text-muted)]">Every browser and device signed in to your account, including this one, will be signed out. You will need to sign in again.</p>
      </Dialog>
    </Card>
  );
}
