import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { ApiError } from '@/lib/api';
import { Alert } from '@/components/ui';

/**
 * Field-level messages from an API error, keyed by dotted field path ("hospital.name").
 * Understands both `details.fields` (domain errors) and FastAPI's `details.errors[].loc` (request validation).
 */
export function serverFieldErrors(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError)) return {};
  const out: Record<string, string> = { ...err.fieldErrors };
  const list = err.details?.errors;
  if (Array.isArray(list)) {
    for (const e of list as { loc?: (string | number)[]; msg?: string }[]) {
      const path = (e.loc ?? []).filter((p) => p !== 'body').join('.');
      if (path && e.msg && !out[path]) out[path] = e.msg.replace(/^Value error, /, '');
    }
  }
  return out;
}

/**
 * Push server field errors into react-hook-form. Returns the messages that could not be attached to a known
 * field so the caller can show them in the form-level alert.
 */
export function applyServerErrors<T extends FieldValues>(err: unknown, setError: UseFormSetError<T>,
  knownFields: readonly string[]): string[] {
  const rest: string[] = [];
  Object.entries(serverFieldErrors(err)).forEach(([path, msg]) => {
    if (knownFields.includes(path)) setError(path as Path<T>, { type: 'server', message: msg });
    else rest.push(msg);
  });
  return rest;
}

/** Form-level error summary shown next to the submit button. */
export function FormError({ error, extra }: { error: unknown; extra?: string[] }) {
  if (!error) return null;
  const e = error instanceof ApiError ? error : null;
  return (
    <Alert tone="danger" title={e?.message ?? 'Something went wrong. Please try again.'}>
      {extra && extra.length > 0 && <ul className="mt-1 list-disc pl-4">{extra.map((m) => <li key={m}>{m}</li>)}</ul>}
      {e?.requestId && <span className="mt-1 block text-xs opacity-70">Reference: {e.requestId}</span>}
    </Alert>
  );
}

/** Mirror of the backend password policy (core/security.py) for an instant hint; the server remains authoritative. */
export function passwordProblems(pw: string): { ok: boolean; checks: { label: string; met: boolean }[] } {
  const classes = [/[a-z]/.test(pw), /[A-Z]/.test(pw), /\d/.test(pw), /[^A-Za-z0-9]/.test(pw)].filter(Boolean).length;
  const checks = [
    { label: 'At least 10 characters', met: pw.length >= 10 },
    { label: 'At most 128 characters', met: pw.length <= 128 },
    { label: 'Mixes at least three of: lowercase, uppercase, digits, symbols', met: classes >= 3 },
  ];
  return { ok: checks.every((c) => c.met), checks };
}

export function PasswordStrength({ value }: { value: string }) {
  const { checks } = passwordProblems(value);
  const score = value ? checks.filter((c) => c.met).length + (value.length >= 14 ? 1 : 0) : 0;
  const label = !value ? 'Not entered' : score <= 2 ? 'Too weak' : score === 3 ? 'Acceptable' : 'Strong';
  return (
    <div className="space-y-1.5" aria-live="polite">
      <div className="flex gap-1" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`h-1.5 flex-1 rounded-full ${i < score
            ? score <= 2 ? 'bg-[var(--critical)]' : score === 3 ? 'bg-[var(--urgent)]' : 'bg-[var(--stable)]'
            : 'bg-[var(--border)]'}`} />
        ))}
      </div>
      <p className="text-xs text-[var(--text-muted)]">Strength: <span className="font-medium">{label}</span></p>
      <ul className="space-y-0.5 text-xs">
        {checks.map((c) => (
          <li key={c.label} className={c.met ? 'text-[var(--stable-ink)]' : 'text-[var(--text-faint)]'}>
            <span aria-hidden>{c.met ? '✓' : '○'}</span> {c.label}<span className="sr-only">{c.met ? ' (met)' : ' (not met)'}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Indian mobile: accept +91 / 0 prefixes, spaces and dashes; must be 10 digits starting 6–9. */
export function normaliseIndianMobile(raw: string): string | null {
  let d = raw.replace(/[^\d+]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (d.startsWith('0091')) d = d.slice(4);
  else if (d.startsWith('91') && d.length === 12) d = d.slice(2);
  else if (d.startsWith('0') && d.length === 11) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : null;
}
