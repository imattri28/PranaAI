import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck, ChevronRight } from 'lucide-react';
import clsx from 'clsx';
import { get, post } from '@/lib/api';
import { useDocumentTitle, useLiveInvalidation } from '@/lib/hooks';
import { dateTime, timeAgo } from '@/lib/format';
import type { NotificationItem } from '@/lib/types';
import { Button, Card, EmptyState, ErrorState, PageHeader, Spinner } from '@/components/ui';
import { FormError } from '@/features/public/_parts/forms';

interface Inbox { items: NotificationItem[]; unread: number }

export default function Notifications() {
  useDocumentTitle('Notifications');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notifications', 'list'], queryFn: () => get<Inbox>('/notifications?limit=50') });
  useLiveInvalidation(['notification.created', 'referral.updated'], [['notifications']]);

  const markOne = useMutation({
    mutationFn: (id: string) => post<null>(`/notifications/${id}/read`),
    onMutate: (id) => {
      // Optimistic: reflect the read state immediately.
      qc.setQueryData<Inbox>(['notifications', 'list'], (old) => old && {
        unread: Math.max(0, old.unread - (old.items.find((n) => n.id === id && !n.read_at) ? 1 : 0)),
        items: old.items.map((n) => (n.id === id ? { ...n, read_at: n.read_at ?? new Date().toISOString() } : n)),
      });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const markAll = useMutation({
    mutationFn: () => post<null>('/notifications/read-all'),
    onSettled: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const unread = q.data?.unread ?? 0;

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Notifications" description="Updates about your requests. We also send an SMS for important updates if you have allowed it in Consent settings."
        actions={unread > 0 && <Button size="sm" variant="secondary" loading={markAll.isPending} onClick={() => markAll.mutate()} icon={<CheckCheck className="size-4" aria-hidden />}>Mark all as read</Button>} />
      {markAll.error && <div className="mb-4"><FormError error={markAll.error} /></div>}
      <div aria-live="polite">
        {q.isPending ? <Spinner label="Loading notifications" />
          : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
            : q.data.items.length === 0 ? (
              <Card><EmptyState icon={<Bell className="size-8" aria-hidden />} title="No notifications yet">When a hospital reviews or answers one of your requests, you will see it here.</EmptyState></Card>
            ) : (
              <Card as="div">
                <p className="sr-only">{unread} unread</p>
                <ul className="divide-y divide-[var(--border)]">
                  {q.data.items.map((n) => {
                    const referralId = n.data?.referral_id;
                    const body = (
                      <>
                        <span className={clsx('mt-1.5 size-2 shrink-0 rounded-full', n.read_at ? 'bg-transparent' : 'bg-[var(--primary)]')} aria-hidden />
                        <div className="min-w-0 flex-1">
                          <p className={clsx('text-sm', n.read_at ? 'text-[var(--text-muted)]' : 'font-semibold text-[var(--text-main)]')}>
                            {n.title}{!n.read_at && <span className="sr-only"> (unread)</span>}
                          </p>
                          <p className="mt-0.5 text-sm text-[var(--text-muted)]">{n.body}</p>
                          <p className="mt-1 text-xs text-[var(--text-faint)]"><time dateTime={n.created_at} title={dateTime(n.created_at)}>{timeAgo(n.created_at)}</time></p>
                        </div>
                      </>
                    );
                    return (
                      <li key={n.id} className="flex items-stretch">
                        {referralId ? (
                          <Link to={`/care/referrals/${referralId}`} onClick={() => !n.read_at && markOne.mutate(n.id)}
                            className="flex flex-1 items-start gap-3 px-4 py-3.5 hover:bg-[var(--bg-card-subtle)]">
                            {body}<ChevronRight className="mt-1 size-4 shrink-0 text-[var(--text-faint)]" aria-hidden />
                          </Link>
                        ) : (
                          <div className="flex flex-1 items-start gap-3 px-4 py-3.5">
                            {body}
                            {!n.read_at && <Button size="sm" variant="ghost" onClick={() => markOne.mutate(n.id)} aria-label={`Mark “${n.title}” as read`}>Mark read</Button>}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            )}
      </div>
    </div>
  );
}
