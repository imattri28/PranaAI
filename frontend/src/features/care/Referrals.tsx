import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, ClipboardList } from 'lucide-react';
import { get } from '@/lib/api';
import { useDocumentTitle, useLiveInvalidation } from '@/lib/hooks';
import { dateTime, timeAgo } from '@/lib/format';
import type { Referral } from '@/lib/types';
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from '@/components/ui';
import { btn } from '@/features/public/_parts/content';
import { isOpen, ReferralStatusBadge, UrgencyBadge } from './_parts/referral';

export default function Referrals() {
  useDocumentTitle('My requests');
  const q = useQuery({
    queryKey: ['referrals', 'mine'],
    queryFn: async () => (await get<{ items: Referral[] }>('/referrals/mine')).items,
    refetchInterval: 60_000,
  });
  useLiveInvalidation(['referral.updated'], [['referrals', 'mine']]);

  const open = q.data?.filter((r) => isOpen(r.status)) ?? [];
  const past = q.data?.filter((r) => !isOpen(r.status)) ?? [];

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="My requests" description="Requests you have sent asking a hospital to confirm it can receive you. A confirmation is not a bed booking."
        actions={<Link to="/care" className={btn('primary', 'sm')}>New search</Link>} />
      <div aria-live="polite">
        {q.isPending ? <Spinner label="Loading your requests" />
          : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
            : q.data.length === 0 ? (
              <Card>
                <EmptyState icon={<ClipboardList className="size-8" aria-hidden />} title="No requests yet"
                  action={<Link to="/care" className={btn('primary')}>Find a hospital</Link>}>
                  Find a suitable hospital, then use “Request confirmation” to ask whether it can receive you.
                </EmptyState>
              </Card>
            ) : (
              <div className="space-y-6">
                {open.length > 0 && <Group title="Open" items={open} />}
                {past.length > 0 && <Group title="Past" items={past} />}
              </div>
            )}
      </div>
    </div>
  );
}

function Group({ title, items }: { title: string; items: Referral[] }) {
  return (
    <section aria-labelledby={`g-${title}`}>
      <h2 id={`g-${title}`} className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-faint)]">{title} ({items.length})</h2>
      <Card as="div">
        <ul className="divide-y divide-[var(--border)]">
          {items.map((r) => (
            <li key={r.id}>
              <Link to={`/care/referrals/${r.id}`} className="flex items-center gap-3 px-4 py-3.5 hover:bg-[var(--bg-card-subtle)]">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-medium text-[var(--text-main)]">{r.hospital.name}</p>
                    <ReferralStatusBadge status={r.status} />
                    {r.urgency !== 'ROUTINE' && <UrgencyBadge urgency={r.urgency} />}
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--text-faint)]">
                    Ref {r.reference} · sent {timeAgo(r.created_at)}
                    {isOpen(r.status) && ` · expires ${dateTime(r.expires_at)}`}
                  </p>
                </div>
                <ChevronRight className="size-4 shrink-0 text-[var(--text-faint)]" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}
