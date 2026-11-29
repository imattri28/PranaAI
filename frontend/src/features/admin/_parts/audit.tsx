import { useMutation } from '@tanstack/react-query';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { Alert, Button } from '@/components/ui';
import { get } from '@/lib/api';
import { time } from '@/lib/format';
import { errorMessage } from './data';
import type { AuditVerifyResult } from './types';

/** Recompute the audit hash chain on demand and report the first broken link, if any. */
export function AuditChainVerify({ compact }: { compact?: boolean }) {
  const m = useMutation({
    mutationFn: async () => ({ ...(await get<AuditVerifyResult>('/admin/audit/verify')), at: new Date().toISOString() }),
  });
  return (
    <div className="space-y-3">
      <Button variant={compact ? 'secondary' : 'primary'} onClick={() => m.mutate()} loading={m.isPending} icon={<ShieldCheck className="size-4" aria-hidden />}>
        Verify audit chain
      </Button>
      <div aria-live="polite">
        {m.isError && <Alert tone="danger" title="Verification could not run">{errorMessage(m.error)}</Alert>}
        {m.data && (m.data.ok
          ? <Alert tone="success" title="Chain intact">Every audit entry's hash matches its content and predecessor. Checked at {time(m.data.at)}.</Alert>
          : (
            <div className="flex gap-2 rounded-[var(--radius-sm)] border border-[var(--critical)] bg-[var(--critical-soft)] p-3.5 text-sm text-[var(--critical-ink)]" role="alert">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <div><p className="font-semibold">Chain broken</p><p>The first entry whose hash does not match is #{m.data.first_broken_id ?? 'unknown'}. Treat the log after this point as potentially altered and escalate.</p></div>
            </div>
          ))}
      </div>
    </div>
  );
}
