import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, KeyRound, LinkIcon } from 'lucide-react';
import { ApiError, post } from '@/lib/api';
import { useDocumentTitle } from '@/lib/hooks';
import { Button, Card, Field, Input } from '@/components/ui';
import { btn } from '@/features/public/_parts/content';
import { applyServerErrors, FormError, PasswordStrength, passwordProblems } from '@/features/public/_parts/forms';

const schema = z.object({
  password: z.string().refine((v) => passwordProblems(v).ok, 'Choose a password that meets all the rules below'),
  confirm: z.string(),
}).refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'The passwords do not match' });
type FormValues = z.infer<typeof schema>;

export default function AcceptInvite() {
  useDocumentTitle('Set your password');
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const { register, handleSubmit, watch, setError, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(schema), defaultValues: { password: '', confirm: '' },
  });
  const password = watch('password');

  const accept = useMutation({
    mutationFn: (v: FormValues) => post<null>('/auth/invite/accept', { token, password: v.password }, { auth: false }),
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'PASSWORD_WEAK') setError('password', { type: 'server', message: err.message });
      else applyServerErrors(err, setError, ['password']);
    },
  });
  const linkProblem = accept.error instanceof ApiError && (accept.error.code === 'INVITE_INVALID' || accept.error.code === 'INVITE_USED');

  return (
    <div className="mx-auto max-w-md px-4 py-12 sm:py-16">
      {!token || linkProblem ? (
        <Card className="p-6 text-center">
          <LinkIcon className="mx-auto size-8 text-[var(--text-faint)]" aria-hidden />
          <h1 className="mt-3 text-xl font-semibold text-[var(--text-main)]">
            {accept.error instanceof ApiError && accept.error.code === 'INVITE_USED' ? 'This invitation has already been used' : 'This invitation link is not valid'}
          </h1>
          <p className="mt-2 text-sm text-[var(--text-muted)]">
            {accept.error instanceof ApiError && accept.error.code === 'INVITE_USED'
              ? 'Your password is already set. Sign in with your work email.'
              : 'The link may be incomplete or expired. Ask the person who invited you to send a new invitation.'}
          </p>
          <Link to="/sign-in" className={btn('primary', 'md', 'mt-5')}>Go to Hospital &amp; authority sign in</Link>
        </Card>
      ) : accept.isSuccess ? (
        <Card className="p-6 text-center" role="status">
          <CheckCircle2 className="mx-auto size-10 text-[var(--stable)]" aria-hidden />
          <h1 className="mt-3 text-xl font-semibold text-[var(--text-main)]">Your password is set</h1>
          <p className="mt-2 text-sm text-[var(--text-muted)]">You can now sign in with your work email and new password. You may be asked to set up two-step verification.</p>
          <Link to="/sign-in" className={btn('primary', 'md', 'mt-5')}>Sign in</Link>
        </Card>
      ) : (
        <>
          <div className="mb-6 text-center">
            <span className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-[var(--primary-light)] text-[var(--primary-ink)]"><KeyRound className="size-5" aria-hidden /></span>
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-main)]">Set your password</h1>
            <p className="mt-1 text-sm text-[var(--text-muted)]">You have been invited to Prana AI. Choose a password to activate your account.</p>
          </div>
          <Card className="p-5 sm:p-6">
            <form noValidate className="space-y-4" onSubmit={handleSubmit((v) => accept.mutate(v))}>
              <Field label="New password" htmlFor="password" required error={errors.password?.message}>
                <Input id="password" type="password" autoComplete="new-password" autoFocus aria-invalid={!!errors.password}
                  aria-describedby="pw-strength" {...register('password')} />
              </Field>
              <div id="pw-strength"><PasswordStrength value={password} /></div>
              <Field label="Confirm password" htmlFor="confirm" required error={errors.confirm?.message}>
                <Input id="confirm" type="password" autoComplete="new-password" aria-invalid={!!errors.confirm} {...register('confirm')} />
              </Field>
              <p className="text-xs text-[var(--text-faint)]">Use a password you do not use anywhere else. A passphrase of several words is easy to remember and hard to guess.</p>
              <div aria-live="polite">{accept.error && !(accept.error instanceof ApiError && accept.error.code === 'PASSWORD_WEAK') && <FormError error={accept.error} />}</div>
              <Button type="submit" size="lg" className="w-full" loading={accept.isPending}>Set password</Button>
            </form>
          </Card>
        </>
      )}
    </div>
  );
}
