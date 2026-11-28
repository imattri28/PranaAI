import clsx from 'clsx';
import { useState } from 'react';
import { Check, ChevronLeft, ChevronRight, CircleSlash, Clock, Copy, Eye, ShieldCheck, ShieldX } from 'lucide-react';
import { Alert, Badge, Button } from '@/components/ui';
import { humanize } from '@/lib/format';
import type { VerificationStatus } from './types';

const V_META: Record<VerificationStatus, { label: string; tone: 'warning' | 'info' | 'success' | 'danger' | 'neutral'; Icon: typeof Check }> = {
  PENDING: { label: 'Pending', tone: 'warning', Icon: Clock },
  UNDER_REVIEW: { label: 'Under review', tone: 'info', Icon: Eye },
  VERIFIED: { label: 'Verified', tone: 'success', Icon: ShieldCheck },
  SUSPENDED: { label: 'Suspended', tone: 'danger', Icon: CircleSlash },
  REJECTED: { label: 'Rejected', tone: 'neutral', Icon: ShieldX },
};

export function verificationLabel(s: string) {
  return V_META[s as VerificationStatus]?.label ?? humanize(s);
}

export function VerificationChip({ status }: { status: string }) {
  const m = V_META[status as VerificationStatus];
  if (!m) return <Badge>{humanize(status)}</Badge>;
  return <Badge tone={m.tone} icon={<m.Icon className="size-3.5" aria-hidden />}>{m.label}</Badge>;
}

export function AccountStatusChip({ status }: { status: string }) {
  const tone = status === 'ACTIVE' ? 'success' : status === 'DISABLED' ? 'danger' : status === 'INVITED' ? 'info' : 'neutral';
  return <Badge tone={tone}>{humanize(status)}</Badge>;
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard unavailable: the value stays selectable on screen */ }
  };
  return (
    <Button type="button" size="sm" variant="secondary" onClick={copy} icon={copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}>
      <span aria-live="polite">{copied ? 'Copied' : label}</span>
    </Button>
  );
}

/** Development builds echo invitation links; production sends them only by email. */
export function InviteLinkNotice({ url, email }: { url: string | null; email?: string }) {
  if (!url) {
    return <Alert tone="success" title="Invitation sent">{email ? `An invitation email was sent to ${email}.` : 'The invitation was sent by email.'}</Alert>;
  }
  return (
    <Alert tone="info" title="Invitation link (development only)">
      <p className="mb-2">Production environments email this link and never display it. Share it only with the invitee.</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded bg-[var(--bg-card)] px-2 py-1 text-xs text-[var(--text-main)]">{url}</code>
        <CopyButton value={url} label="Copy link" />
      </div>
    </Alert>
  );
}

export function Pagination({ total, limit, offset, onChange }: { total: number; limit: number; offset: number; onChange: (offset: number) => void }) {
  if (total === 0) return null;
  const from = offset + 1;
  const to = Math.min(offset + limit, total);
  return (
    <nav className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-5 py-3 text-sm text-[var(--text-muted)]" aria-label="Pagination">
      <span className="tabular-nums">{from}–{to} of {total.toLocaleString('en-IN')}</span>
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))} icon={<ChevronLeft className="size-4" aria-hidden />}>Previous</Button>
        <Button size="sm" variant="secondary" disabled={to >= total} onClick={() => onChange(offset + limit)}>Next<ChevronRight className="size-4" aria-hidden /></Button>
      </div>
    </nav>
  );
}

export function shortId(id: string | null | undefined, n = 8) {
  if (!id) return '—';
  return id.length > n ? `${id.slice(0, n)}…` : id;
}

// ---------------------------------------------------------------- JSON diff
function render(v: unknown): string {
  if (v === undefined) return '—';
  if (typeof v === 'string') return v;
  return JSON.stringify(v, null, 2);
}

/** Key-by-key comparison of an audit entry's before/after snapshots; changed keys are highlighted. */
export function JsonDiff({ before, after }: { before: Record<string, unknown> | null; after: Record<string, unknown> | null }) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].sort();
  if (keys.length === 0) return <p className="text-xs text-[var(--text-faint)]">No before/after snapshot recorded for this event.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-left text-xs">
        <thead>
          <tr className="text-[var(--text-faint)]">
            <th scope="col" className="w-40 py-1.5 pr-3 font-semibold uppercase tracking-wide">Field</th>
            <th scope="col" className="py-1.5 pr-3 font-semibold uppercase tracking-wide">Before</th>
            <th scope="col" className="py-1.5 font-semibold uppercase tracking-wide">After</th>
          </tr>
        </thead>
        <tbody className="font-mono">
          {keys.map((k) => {
            const b = before?.[k];
            const a = after?.[k];
            const changed = JSON.stringify(b) !== JSON.stringify(a);
            return (
              <tr key={k} className={clsx('border-t border-[var(--border)] align-top', changed && 'bg-[var(--urgent-soft)]')}>
                <th scope="row" className="py-1.5 pr-3 font-medium text-[var(--text-main)]">
                  {k}{changed && <span className="ml-1.5 rounded bg-[var(--urgent)] px-1 font-sans text-[10px] font-semibold uppercase text-white">changed</span>}
                </th>
                <td className={clsx('whitespace-pre-wrap break-all py-1.5 pr-3', changed && b !== undefined ? 'text-[var(--critical-ink)] line-through decoration-1' : 'text-[var(--text-muted)]')}>
                  {b === undefined ? <span className="text-[var(--text-faint)]">absent</span> : render(b)}
                </td>
                <td className={clsx('whitespace-pre-wrap break-all py-1.5', changed ? 'font-semibold text-[var(--stable-ink)]' : 'text-[var(--text-muted)]')}>
                  {a === undefined ? <span className="font-normal text-[var(--text-faint)]">absent</span> : render(a)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ObjectView({ value }: { value: Record<string, unknown> | null }) {
  if (!value || Object.keys(value).length === 0) return <span className="text-xs text-[var(--text-faint)]">None</span>;
  return <pre className="max-h-48 overflow-auto rounded bg-[var(--bg-card-subtle)] p-2 text-xs text-[var(--text-main)]">{JSON.stringify(value, null, 2)}</pre>;
}
