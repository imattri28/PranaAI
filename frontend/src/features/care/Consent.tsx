import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowLeft, Building2, FileCheck2, MapPin, MessageSquareText } from 'lucide-react';
import { del, get, post } from '@/lib/api';
import { useDocumentTitle } from '@/lib/hooks';
import { dateTime } from '@/lib/format';
import type { Hospital, Referral } from '@/lib/types';
import { Alert, Button, Card, CardHeader, Dialog, EmptyState, ErrorState, PageHeader, Spinner } from '@/components/ui';
import { FormError } from '@/features/public/_parts/forms';
import { isOpen } from './_parts/referral';

interface ConsentRecord {
  id: string;
  purpose: 'TERMS_OF_SERVICE' | 'LOCATION_FOR_SEARCH' | 'SHARE_WITH_HOSPITAL' | 'SMS_NOTIFICATIONS';
  policy_version: string;
  granted_at: string;
  recipient_hospital_id: string | null;
}
type Toggleable = 'SMS_NOTIFICATIONS' | 'LOCATION_FOR_SEARCH';

const TOGGLES: { purpose: Toggleable; title: string; Icon: typeof MapPin; body: string }[] = [
  {
    purpose: 'SMS_NOTIFICATIONS', title: 'SMS updates', Icon: MessageSquareText,
    body: 'When a hospital confirms, declines or does not answer one of your requests, we also send a text message to your mobile number. When this is off, updates appear only in the app.',
  },
  {
    purpose: 'LOCATION_FOR_SEARCH', title: 'Use my location for searches', Icon: MapPin,
    body: 'Records that you are happy for Find care to use your device location without asking you first in the app. Your browser still asks for permission. Location is sent only with each search and is not saved in your profile.',
  },
];

export default function Consent() {
  useDocumentTitle('Consent settings');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['consents'], queryFn: () => get<ConsentRecord[]>('/patients/me/consents') });
  const referrals = useQuery({
    queryKey: ['referrals', 'mine'],
    queryFn: async () => (await get<{ items: Referral[] }>('/referrals/mine')).items,
  });
  const [withdrawing, setWithdrawing] = useState<ConsentRecord | null>(null);

  const consents = q.data ?? [];
  const shares = consents.filter((c) => c.purpose === 'SHARE_WITH_HOSPITAL' && c.recipient_hospital_id);
  const terms = consents.find((c) => c.purpose === 'TERMS_OF_SERVICE');
  const hospitals = useQueries({
    queries: [...new Set(shares.map((s) => s.recipient_hospital_id!))].map((id) => ({
      queryKey: ['hospital', id], queryFn: () => get<Hospital>(`/hospitals/${id}`), staleTime: 10 * 60_000, retry: false,
    })),
  });
  const hospitalName = (id: string) => hospitals.find((h) => h.data?.id === id)?.data?.name;
  const openCount = (hid: string) => (referrals.data ?? []).filter((r) => r.hospital.id === hid && isOpen(r.status)).length;

  const grant = useMutation({
    mutationFn: (purpose: Toggleable) => post<ConsentRecord>('/patients/me/consents', { purpose }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['consents'] }),
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => del<null>(`/patients/me/consents/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['consents'] });
      qc.invalidateQueries({ queryKey: ['referrals'] });
      setWithdrawing(null);
    },
  });
  const busy = grant.isPending || withdraw.isPending;
  const toggleError = grant.error ?? (withdrawing ? null : withdraw.error);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link to="/care/profile" className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-main)]">
        <ArrowLeft className="size-4" aria-hidden />Profile
      </Link>
      <PageHeader title="Consent settings" description={<>What you have agreed to, and what you can change. Every change is recorded with the date and policy version. Read the <Link to="/privacy" className="text-[var(--primary)] underline">Privacy policy</Link> for full details.</>} />

      {q.isPending ? <Spinner label="Loading your consent settings" />
        : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
          : (
            <>
              <Card>
                <CardHeader title="Optional permissions" subtitle="Turn these on or off at any time." />
                <ul className="divide-y divide-[var(--border)]">
                  {TOGGLES.map((t) => {
                    const active = consents.find((c) => c.purpose === t.purpose && !c.recipient_hospital_id);
                    const id = `consent-${t.purpose}`;
                    return (
                      <li key={t.purpose} className="flex items-start gap-3 px-5 py-4">
                        <t.Icon className="mt-0.5 size-5 shrink-0 text-[var(--primary)]" aria-hidden />
                        <div className="min-w-0 flex-1">
                          <p id={id} className="font-medium text-[var(--text-main)]">{t.title}</p>
                          <p className="mt-0.5 text-sm text-[var(--text-muted)]">{t.body}</p>
                          {active && <p className="mt-1 text-xs text-[var(--text-faint)]">On since {dateTime(active.granted_at)} · policy {active.policy_version}</p>}
                        </div>
                        <Switch labelledBy={id} checked={!!active} disabled={busy}
                          onChange={(on) => (on ? grant.mutate(t.purpose) : active && withdraw.mutate(active.id))} />
                      </li>
                    );
                  })}
                </ul>
                {toggleError && <div className="px-5 pb-4" aria-live="polite"><FormError error={toggleError} /></div>}
              </Card>

              <Card>
                <CardHeader title="Hospitals you share details with"
                  subtitle="Given each time you send a hospital a request. The hospital can see your name, phone number and the note you wrote for that request." />
                {shares.length === 0 ? (
                  <EmptyState icon={<Building2 className="size-8" aria-hidden />} title="You are not sharing details with any hospital">
                    When you ask a hospital to confirm it can receive you, you will be asked for permission first.
                  </EmptyState>
                ) : (
                  <ul className="divide-y divide-[var(--border)]">
                    {shares.map((c) => {
                      const hid = c.recipient_hospital_id!;
                      const n = openCount(hid);
                      return (
                        <li key={c.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-[var(--text-main)]">{hospitalName(hid) ?? 'Hospital no longer listed'}</p>
                            <p className="text-xs text-[var(--text-faint)]">Shared since {dateTime(c.granted_at)} · policy {c.policy_version}{n > 0 ? ` · ${n} open ${n === 1 ? 'request' : 'requests'}` : ''}</p>
                          </div>
                          <Button size="sm" variant="danger" onClick={() => { withdraw.reset(); setWithdrawing(c); }}>Withdraw</Button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>

              <Card>
                <CardHeader title="Terms of use" />
                <div className="flex items-start gap-3 p-5">
                  <FileCheck2 className="mt-0.5 size-5 shrink-0 text-[var(--primary)]" aria-hidden />
                  <div className="text-sm text-[var(--text-muted)]">
                    {terms ? <p>You accepted the <Link to="/terms" className="text-[var(--primary)] underline">Terms of use</Link> and <Link to="/privacy" className="text-[var(--primary)] underline">Privacy policy</Link> on {dateTime(terms.granted_at)} (version {terms.policy_version}).</p>
                      : <p>We have no record of your acceptance of the terms on this account.</p>}
                    <p className="mt-1.5">This is needed to use your account, so it cannot be withdrawn here. To close your account and have your data deleted, contact the Prana AI team through the <Link to="/contact" className="text-[var(--primary)] underline">Contact page</Link>.</p>
                  </div>
                </div>
              </Card>
            </>
          )}

      <Dialog open={!!withdrawing} onClose={() => setWithdrawing(null)} title="Stop sharing with this hospital?"
        footer={<>
          <Button variant="secondary" onClick={() => setWithdrawing(null)}>Keep sharing</Button>
          <Button variant="danger" loading={withdraw.isPending} onClick={() => withdrawing && withdraw.mutate(withdrawing.id)}>Withdraw consent</Button>
        </>}>
        {withdrawing && (
          <div className="space-y-3 text-sm text-[var(--text-muted)]">
            <p>You are withdrawing permission to share your details with <strong className="text-[var(--text-main)]">{hospitalName(withdrawing.recipient_hospital_id!) ?? 'this hospital'}</strong>. Requests the hospital has already answered stay in its records. To contact this hospital again later you would send a new request.</p>
            <Alert tone="warning" title="Open requests will be cancelled">
              {openCount(withdrawing.recipient_hospital_id!) > 0
                ? `You have ${openCount(withdrawing.recipient_hospital_id!)} open request(s) with this hospital. Withdrawing cancels them.`
                : 'Any open request to this hospital will be cancelled.'}
            </Alert>
            {withdraw.error && <FormError error={withdraw.error} />}
          </div>
        )}
      </Dialog>
    </div>
  );
}

function Switch({ checked, onChange, disabled, labelledBy }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; labelledBy: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-labelledby={labelledBy} disabled={disabled}
      onClick={() => onChange(!checked)}
      className={clsx('relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)] disabled:opacity-60',
        checked ? 'border-[var(--primary)] bg-[var(--primary)]' : 'border-[var(--border-hover)] bg-[var(--bg-card-subtle)]')}>
      <span className={clsx('inline-block size-4.5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-5.5' : 'translate-x-0.5')} aria-hidden />
      <span className="sr-only">{checked ? 'On' : 'Off'}</span>
    </button>
  );
}
