import clsx from 'clsx';
import {
  forwardRef, useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode,
  type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { AlertTriangle, CheckCircle2, CircleSlash, Clock, HelpCircle, Inbox, Loader2, Lock, X } from 'lucide-react';
import type { AvailabilityStatus } from '@/lib/types';
import { timeAgo } from '@/lib/format';
import { ApiError } from '@/lib/api';

export { Spinner, FullPageSpinner } from './Spinner';

// ---------------------------------------------------------------- Button
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'emergency';
const variants: Record<Variant, string> = {
  primary: 'bg-[var(--primary)] text-white hover:bg-[var(--primary-dark)] shadow-sm',
  secondary: 'bg-[var(--bg-card)] text-[var(--text-main)] border border-[var(--border)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-card-subtle)]',
  ghost: 'text-[var(--text-muted)] hover:bg-[var(--bg-card-subtle)] hover:text-[var(--text-main)]',
  danger: 'bg-[var(--critical-soft)] text-[var(--critical-ink)] border border-[color-mix(in_srgb,var(--critical)_30%,transparent)] hover:bg-[color-mix(in_srgb,var(--critical)_14%,white)]',
  emergency: 'bg-[var(--critical)] text-white hover:bg-[var(--critical-dark)] shadow-sm',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, icon, className, children, disabled, ...rest }, ref) {
  return (
    <button
      ref={ref}
      className={clsx(
        'inline-flex items-center justify-center gap-2 rounded-[var(--radius-sm)] font-medium transition-colors',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]',
        'disabled:opacity-55 disabled:cursor-not-allowed',
        size === 'sm' && 'h-8 px-3 text-sm', size === 'md' && 'h-10 px-4 text-sm', size === 'lg' && 'h-12 px-5 text-base',
        variants[variant], className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

// ---------------------------------------------------------------- Card
export function Card({ className, children, as: As = 'section', ...rest }:
  { className?: string; children: ReactNode; as?: 'section' | 'div' | 'article' } & Record<string, unknown>) {
  return (
    <As className={clsx('rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-card)] shadow-[var(--shadow-sm)]', className)} {...rest}>
      {children}
    </As>
  );
}

export function CardHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
      <div className="min-w-0">
        <h2 className="text-base font-semibold text-[var(--text-main)]">{title}</h2>
        {subtitle && <p className="mt-0.5 text-sm text-[var(--text-muted)]">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- Badge
type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'primary';
const tones: Record<Tone, string> = {
  neutral: 'bg-[var(--bg-card-subtle)] text-[var(--text-muted)] border-[var(--border)]',
  success: 'bg-[var(--stable-soft)] text-[var(--stable-ink)] border-[color-mix(in_srgb,var(--stable)_25%,transparent)]',
  warning: 'bg-[var(--urgent-soft)] text-[var(--urgent-ink)] border-[color-mix(in_srgb,var(--urgent)_25%,transparent)]',
  danger: 'bg-[var(--critical-soft)] text-[var(--critical-ink)] border-[color-mix(in_srgb,var(--critical)_25%,transparent)]',
  info: 'bg-[var(--info-soft)] text-[var(--info-ink)] border-[color-mix(in_srgb,var(--info)_25%,transparent)]',
  primary: 'bg-[var(--primary-light)] text-[var(--primary-ink)] border-[color-mix(in_srgb,var(--primary)_25%,transparent)]',
};

export function Badge({ tone = 'neutral', children, icon, className }: { tone?: Tone; children: ReactNode; icon?: ReactNode; className?: string }) {
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap', tones[tone], className)}>
      {icon}{children}
    </span>
  );
}

// ---------------------------------------------------------------- availability (safety-critical UX)
const STATUS_META: Record<AvailabilityStatus, { label: string; tone: Tone; Icon: typeof CheckCircle2 }> = {
  AVAILABLE: { label: 'Reported available', tone: 'success', Icon: CheckCircle2 },
  OCCUPIED: { label: 'Full', tone: 'danger', Icon: CircleSlash },
  RESERVED: { label: 'All reserved', tone: 'warning', Icon: Lock },
  OUT_OF_SERVICE: { label: 'Out of service', tone: 'neutral', Icon: CircleSlash },
  STALE: { label: 'Out of date', tone: 'warning', Icon: Clock },
  UNKNOWN: { label: 'No data', tone: 'neutral', Icon: HelpCircle },
};

/** Status chip that never relies on colour alone: always icon + words. */
/** `available` is omitted or null when the hospital publishes status only: then just the status label is shown. */
export function StatusChip({ status, available }: { status: AvailabilityStatus; available?: number | null }) {
  const m = STATUS_META[status];
  return (
    <Badge tone={m.tone} icon={<m.Icon className="size-3.5" aria-hidden />}>
      {status === 'AVAILABLE' && available !== undefined && available !== null ? `${available} reported available` : m.label}
    </Badge>
  );
}

/** Source + age label, required next to any availability figure. */
export function Freshness({ at, source, thresholdMinutes }: { at: string | null; source?: string | null; thresholdMinutes?: number }) {
  if (!at) return <span className="text-xs text-[var(--text-faint)]">Never reported</span>;
  const ageMin = (Date.now() - new Date(at).getTime()) / 60000;
  const stale = thresholdMinutes !== undefined && ageMin > thresholdMinutes;
  return (
    <span className={clsx('inline-flex items-center gap-1 text-xs', stale ? 'text-[var(--urgent-ink)]' : 'text-[var(--text-faint)]')}>
      <Clock className="size-3" aria-hidden />
      <span>Updated {timeAgo(at)}{source ? ` · ${sourceLabel(source)}` : ''}</span>
    </span>
  );
}

export function sourceLabel(s: string) {
  return ({ PORTAL: 'hospital staff', API: 'hospital system', CSV: 'file upload', HMIS_AGENT: 'HMIS connector', SYSTEM: 'system' } as Record<string, string>)[s] ?? s.toLowerCase();
}

/** Internal marker for synthetic records, shown to platform operators only (admin views). */
export function DemoBadge({ show }: { show?: boolean }) {
  if (!show) return null;
  return <Badge tone="neutral" className="text-[11px]">Synthetic</Badge>;
}

// ---------------------------------------------------------------- form controls
const control = 'w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-card)] px-3 text-sm text-[var(--text-main)] placeholder:text-[var(--text-faint)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[color-mix(in_srgb,var(--primary)_25%,transparent)] disabled:opacity-60 aria-[invalid=true]:border-[var(--critical)]';

export function Field({ label, hint, error, children, required, htmlFor }:
  { label: string; hint?: ReactNode; error?: string; children: ReactNode; required?: boolean; htmlFor?: string }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-medium text-[var(--text-main)]">
        {label}{required && <span className="text-[var(--critical)]" aria-hidden> *</span>}
      </label>
      {children}
      {error ? <p role="alert" className="text-xs text-[var(--critical-ink)]">{error}</p>
        : hint ? <p className="text-xs text-[var(--text-faint)]">{hint}</p> : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} className={clsx(control, 'h-10', className)} {...p} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...p }, ref) {
  return <select ref={ref} className={clsx(control, 'h-10 pr-8', className)} {...p}>{children}</select>;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...p }, ref) {
  return <textarea ref={ref} className={clsx(control, 'min-h-24 py-2', className)} {...p} />;
});

export function Checkbox({ label, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  const id = useId();
  return (
    <label htmlFor={p.id || id} className="flex items-start gap-2.5 text-sm text-[var(--text-main)]">
      <input id={p.id || id} type="checkbox" className="mt-0.5 size-4 accent-[var(--primary)]" {...p} />
      <span>{label}</span>
    </label>
  );
}

// ---------------------------------------------------------------- feedback
export function Alert({ tone = 'info', title, children, action }: { tone?: Tone; title?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={clsx('flex gap-3 rounded-[var(--radius-sm)] border p-3.5 text-sm', tones[tone])}>
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={clsx(title && 'mt-0.5', 'opacity-95')}>{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const e = error instanceof ApiError ? error : null;
  return (
    <Alert tone="danger" title="Could not load this information"
      action={onRetry && <Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button>}>
      {e?.message ?? 'Unexpected error.'}{e?.requestId && <span className="block text-xs opacity-70">Reference: {e.requestId}</span>}
    </Alert>
  );
}

export function EmptyState({ title, children, action, icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <div className="text-[var(--text-faint)]">{icon ?? <Inbox className="size-8" aria-hidden />}</div>
      <p className="font-medium text-[var(--text-main)]">{title}</p>
      {children && <p className="max-w-md text-sm text-[var(--text-muted)]">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function PageHeader({ title, description, actions, eyebrow }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-[var(--primary)]">{eyebrow}</div>}
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-main)]">{title}</h1>
        {description && <p className="mt-1 max-w-3xl text-sm text-[var(--text-muted)]">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-[var(--text-faint)]">{label}</p>
      <p className={clsx('mt-1 text-2xl font-semibold tabular-nums', tone === 'danger' ? 'text-[var(--critical-ink)]' : tone === 'warning' ? 'text-[var(--urgent-ink)]' : 'text-[var(--text-main)]')}>{value}</p>
      {hint && <p className="mt-1 text-xs text-[var(--text-muted)]">{hint}</p>}
    </Card>
  );
}

// ---------------------------------------------------------------- Dialog (native <dialog>, focus-trapped by the browser)
export function Dialog({ open, onClose, title, children, footer, wide }:
  { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} aria-label={title}
      className={clsx('m-auto w-[calc(100%-2rem)] rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-card)] p-0 text-[var(--text-main)] shadow-[var(--shadow-lg)] backdrop:bg-slate-900/40', wide ? 'max-w-3xl' : 'max-w-lg')}>
      {open && (
        <div className="flex max-h-[85vh] flex-col">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
            <h2 className="font-semibold">{title}</h2>
            <button onClick={onClose} className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-card-subtle)]" aria-label="Close dialog"><X className="size-4" /></button>
          </div>
          <div className="overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-[var(--border)] px-5 py-3">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

// ---------------------------------------------------------------- Tabs
export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode }[] }) {
  return (
    <div role="tablist" className="inline-flex rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-card-subtle)] p-0.5">
      {items.map((i) => (
        <button key={i.value} role="tab" aria-selected={value === i.value} onClick={() => onChange(i.value)}
          className={clsx('rounded-[6px] px-3 py-1.5 text-sm font-medium transition-colors',
            value === i.value ? 'bg-[var(--bg-card)] text-[var(--text-main)] shadow-sm' : 'text-[var(--text-muted)] hover:text-[var(--text-main)]')}>
          {i.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- Table
export function Table({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={clsx('overflow-x-auto', className)}>
      <table className="w-full min-w-[640px] text-left text-sm [&_td]:px-4 [&_td]:py-3 [&_th]:px-4 [&_th]:py-2.5 [&_th]:text-xs [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-[var(--text-faint)] [&_thead]:bg-[var(--bg-card-subtle)] [&_tr]:border-b [&_tr]:border-[var(--border)] [&_tbody_tr:last-child]:border-0">
        {children}
      </table>
    </div>
  );
}
