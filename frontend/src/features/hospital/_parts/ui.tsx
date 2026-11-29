/** Small building blocks shared by the hospital-portal pages (built on components/ui). */
import { useEffect, useState, type ReactNode } from 'react';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import {
  AlertOctagon, BadgeCheck, CalendarCheck2, CalendarClock, CalendarX2, Check, CircleAlert, CircleDashed, Clock,
  Copy, Lock, ShieldAlert, ShieldQuestion, Siren, Unplug, Wifi, WifiOff, XCircle,
} from 'lucide-react';
import { ApiError } from '@/lib/api';
import { Alert, Badge, Button, Dialog } from '@/components/ui';
import type { EventStatus, IntegrationHealth } from './api';

// ---------------------------------------------------------------- errors
export function isForbidden(e: unknown) {
  return e instanceof ApiError && e.status === 403;
}

/** Field-level messages from either envelope the API uses (details.fields or details.errors[].loc). */
export function serverFieldErrors(e: unknown): Record<string, string> {
  if (!(e instanceof ApiError)) return {};
  const out: Record<string, string> = { ...e.fieldErrors };
  const list = (e.details?.errors ?? []) as { loc?: (string | number)[]; msg?: string }[];
  if (Array.isArray(list)) {
    for (const item of list) {
      const loc = (item.loc ?? []).filter((p) => p !== 'body');
      if (loc.length && typeof loc[0] === 'string' && item.msg) {
        out[loc[0]] = item.msg.replace(/^Value error, /, '');
      }
    }
  }
  return out;
}

/** Push server field errors into a react-hook-form; returns true if any were mapped. */
export function applyServerErrors<T extends FieldValues>(e: unknown, setError: UseFormSetError<T>, fields: readonly string[]) {
  const fe = serverFieldErrors(e);
  let mapped = false;
  for (const [name, message] of Object.entries(fe)) {
    if (fields.includes(name)) {
      setError(name as Path<T>, { type: 'server', message });
      mapped = true;
    }
  }
  return mapped;
}

export function errorMessage(e: unknown): string {
  if (isForbidden(e)) return 'Your role does not allow this action. Ask a hospital administrator.';
  if (e instanceof ApiError) return e.message;
  return 'Something went wrong. Please try again.';
}

/** Inline alert for a failed mutation; shows the API reference for support. */
export function ServerError({ error, title }: { error: unknown; title?: string }) {
  if (!error) return null;
  const e = error instanceof ApiError ? error : null;
  const fields = serverFieldErrors(error);
  const fieldList = Object.entries(fields);
  return (
    <Alert tone="danger" title={title ?? (isForbidden(error) ? 'Not permitted' : 'Could not save')}>
      <p>{errorMessage(error)}</p>
      {fieldList.length > 0 && (
        <ul className="mt-1 list-disc pl-4 text-xs">
          {fieldList.map(([f, m]) => <li key={f}><span className="font-medium">{f.replace(/_/g, ' ')}</span>: {m}</li>)}
        </ul>
      )}
      {e?.requestId && <span className="mt-1 block text-xs opacity-70">Reference: {e.requestId}</span>}
    </Alert>
  );
}

// ---------------------------------------------------------------- confirm dialog
export function ConfirmDialog({ open, onClose, onConfirm, title, children, confirmLabel = 'Confirm', tone = 'danger', loading, error }: {
  open: boolean; onClose: () => void; onConfirm: () => void; title: string; children: ReactNode;
  confirmLabel?: string; tone?: 'danger' | 'primary'; loading?: boolean; error?: unknown;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={title}
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={loading}>Cancel</Button>
        <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>{confirmLabel}</Button>
      </>}>
      <div className="space-y-3 text-sm text-[var(--text-muted)]">
        {children}
        <ServerError error={error} title="Action failed" />
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- copy
export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <>
      <Button type="button" size="sm" variant="secondary" icon={copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        onClick={async () => {
          try { await navigator.clipboard.writeText(value); setCopied(true); setFailed(false); } catch { setFailed(true); }
        }}>
        {copied ? 'Copied' : label}
      </Button>
      <span className="sr-only" aria-live="polite">{copied ? 'Copied to clipboard' : failed ? 'Copy failed. Select the text and copy it manually.' : ''}</span>
    </>
  );
}

/** Read-only monospace value with a copy button (keys, invite links). */
export function SecretField({ value, label }: { value: string; label: string }) {
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-[var(--text-main)]">{label}</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-card-subtle)] px-3 py-2 font-mono text-xs text-[var(--text-main)] select-all">
          {value}
        </code>
        <CopyButton value={value} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- time
/** Re-render on an interval so countdowns and "x minutes ago" stay current. */
export function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function countdown(toIso: string, now: number): { text: string; overdue: boolean; soon: boolean } {
  const ms = new Date(toIso).getTime() - now;
  if (ms <= 0) return { text: 'expired', overdue: true, soon: true };
  const mins = Math.floor(ms / 60000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const text = h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h left` : h > 0 ? `${h}h ${m}m left` : `${Math.max(m, 1)}m left`;
  return { text, overdue: false, soon: mins < 30 };
}

// ---------------------------------------------------------------- badges (icon + words, never colour alone)
export function VerificationBadge({ status }: { status: string }) {
  if (status === 'VERIFIED') return <Badge tone="success" icon={<BadgeCheck className="size-3.5" aria-hidden />}>Verified</Badge>;
  if (status === 'REJECTED') return <Badge tone="danger" icon={<XCircle className="size-3.5" aria-hidden />}>Rejected</Badge>;
  if (status === 'SUSPENDED') return <Badge tone="danger" icon={<ShieldAlert className="size-3.5" aria-hidden />}>Suspended</Badge>;
  if (status === 'UNDER_REVIEW') return <Badge tone="info" icon={<ShieldQuestion className="size-3.5" aria-hidden />}>Under review</Badge>;
  return <Badge tone="warning" icon={<ShieldQuestion className="size-3.5" aria-hidden />}>Verification pending</Badge>;
}

export const HEALTH_META: Record<IntegrationHealth, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info'; Icon: typeof Wifi; hint: string }> = {
  HEALTHY: { label: 'Healthy', tone: 'success', Icon: Wifi, hint: 'Sending on schedule' },
  DELAYED: { label: 'Delayed', tone: 'warning', Icon: Clock, hint: 'Later than the expected interval' },
  SILENT: { label: 'Silent', tone: 'danger', Icon: WifiOff, hint: 'No successful update for a long time' },
  NEVER_CONNECTED: { label: 'Never connected', tone: 'neutral', Icon: Unplug, hint: 'No successful update yet' },
  REVOKED: { label: 'Revoked', tone: 'neutral', Icon: Lock, hint: 'Key no longer accepted' },
};

export function HealthBadge({ health }: { health: IntegrationHealth }) {
  const m = HEALTH_META[health];
  return <Badge tone={m.tone} icon={<m.Icon className="size-3.5" aria-hidden />}>{m.label}</Badge>;
}

export function EventStatusBadge({ status }: { status: EventStatus }) {
  if (status === 'APPLIED') return <Badge tone="success" icon={<Check className="size-3.5" aria-hidden />}>Applied</Badge>;
  if (status === 'REJECTED') return <Badge tone="danger" icon={<CircleAlert className="size-3.5" aria-hidden />}>Rejected</Badge>;
  if (status === 'OUTDATED') return <Badge tone="warning" icon={<Clock className="size-3.5" aria-hidden />}>Outdated</Badge>;
  return <Badge tone="neutral" icon={<Copy className="size-3.5" aria-hidden />}>Duplicate</Badge>;
}

export function UrgencyBadge({ urgency }: { urgency: 'ROUTINE' | 'URGENT' | 'EMERGENCY' }) {
  if (urgency === 'EMERGENCY') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--critical)] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-white">
        <Siren className="size-3.5" aria-hidden />Emergency
      </span>
    );
  }
  if (urgency === 'URGENT') return <Badge tone="warning" icon={<AlertOctagon className="size-3.5" aria-hidden />}>Urgent</Badge>;
  return <Badge tone="neutral">Routine</Badge>;
}

export function ShiftStatusBadge({ status }: { status: 'SCHEDULED' | 'CONFIRMED' | 'CANCELLED' }) {
  if (status === 'CONFIRMED') return <Badge tone="success" icon={<CalendarCheck2 className="size-3.5" aria-hidden />}>Confirmed</Badge>;
  if (status === 'CANCELLED') return <Badge tone="neutral" icon={<CalendarX2 className="size-3.5" aria-hidden />}>Cancelled</Badge>;
  return <Badge tone="info" icon={<CalendarClock className="size-3.5" aria-hidden />}>Scheduled</Badge>;
}

export function CriticalTag() {
  return <Badge tone="danger" icon={<CircleDashed className="size-3" aria-hidden />}>Critical</Badge>;
}

/** Shown in place of admin-only controls for staff. */
export function ReadOnlyNote({ children }: { children?: ReactNode }) {
  return (
    <p className="inline-flex items-center gap-1.5 text-xs text-[var(--text-faint)]">
      <Lock className="size-3.5" aria-hidden />
      {children ?? 'View only. Hospital administrators can make changes here.'}
    </p>
  );
}

/** Small label/value pair for detail panels. */
export function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-[var(--text-faint)]">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-[var(--text-main)]">{children}</dd>
    </div>
  );
}
