import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, ShieldOff, Trash2, UserPlus } from 'lucide-react';
import { ApiError, del, get, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { useDocumentTitle } from '@/lib/hooks';
import { Alert, Badge, Button, Card, CardHeader, Dialog, EmptyState, ErrorState, Field, Input, PageHeader, Select, Spinner, Table } from '@/components/ui';
import { useHospital } from './context';
import { hk, type StaffMember } from './_parts/api';
import { ConfirmDialog, SecretField, ServerError, applyServerErrors } from './_parts/ui';

const ROLE_LABEL: Record<StaffMember['role'], string> = { HOSPITAL_ADMIN: 'Administrator', HOSPITAL_STAFF: 'Staff' };

const inviteSchema = z.object({
  email: z.string().trim().min(1, 'Enter an email address').email('Enter a valid email address'),
  full_name: z.string().trim().min(2, 'Enter the person’s full name').max(160),
  role: z.enum(['HOSPITAL_STAFF', 'HOSPITAL_ADMIN']),
});
type InviteForm = z.infer<typeof inviteSchema>;

function InviteDialog({ open, onClose, hospitalId }: { open: boolean; onClose: () => void; hospitalId: string }) {
  const qc = useQueryClient();
  const [result, setResult] = useState<{ email: string; url: string | null } | null>(null);
  const { register, handleSubmit, reset, setError, formState: { errors } } = useForm<InviteForm>({ resolver: zodResolver(inviteSchema) });
  const invite = useMutation({
    mutationFn: (v: InviteForm) => post<{ user_id: string; status: string; invite_url: string | null }>(`/hospitals/${hospitalId}/staff`, v),
    onSuccess: (res, v) => { qc.invalidateQueries({ queryKey: hk.staff(hospitalId) }); setResult({ email: v.email, url: res.invite_url }); },
    onError: (e) => applyServerErrors(e, setError, ['email', 'full_name', 'role']),
  });
  useEffect(() => {
    if (open) { reset({ email: '', full_name: '', role: 'HOSPITAL_STAFF' }); invite.reset(); setResult(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (result) {
    return (
      <Dialog open={open} onClose={onClose} title="Invitation created" footer={<Button onClick={onClose}>Done</Button>}>
        <div className="space-y-4">
          <Alert tone="success">An invitation was created for <strong>{result.email}</strong>. They choose their own password when they accept it.</Alert>
          {result.url ? (
            <>
              <SecretField label="Invitation link" value={result.url} />
              <p className="text-xs text-[var(--text-muted)]">
                This link is shown because this is a development environment. In production it is emailed to the person and never displayed here.
                Share it only with the invited person; it signs them in to your hospital.
              </p>
            </>
          ) : <p className="text-sm text-[var(--text-muted)]">The invitation link has been emailed. It expires if not used.</p>}
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog open={open} onClose={onClose} title="Invite a team member"
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="invite-form" loading={invite.isPending}>Send invitation</Button>
      </>}>
      <form id="invite-form" className="space-y-4" noValidate onSubmit={handleSubmit((v) => invite.mutate(v))}>
        <Field label="Full name" htmlFor="inv-name" required error={errors.full_name?.message}>
          <Input id="inv-name" autoComplete="off" aria-invalid={!!errors.full_name} {...register('full_name')} />
        </Field>
        <Field label="Work email" htmlFor="inv-email" required error={errors.email?.message}>
          <Input id="inv-email" type="email" autoComplete="off" aria-invalid={!!errors.email} {...register('email')} />
        </Field>
        <Field label="Role" htmlFor="inv-role" required
          hint="Staff update counts, confirm duty and respond to patient requests. Administrators also manage the profile, roster, integrations and team.">
          <Select id="inv-role" {...register('role')}>
            <option value="HOSPITAL_STAFF">Staff</option>
            <option value="HOSPITAL_ADMIN">Administrator</option>
          </Select>
        </Field>
        <ServerError error={invite.error} title="Could not invite" />
      </form>
    </Dialog>
  );
}

export default function Staff() {
  const { hospital } = useHospital();
  const { user } = useAuth();
  useDocumentTitle('Staff');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: hk.staff(hospital.id), queryFn: () => get<StaffMember[]>(`/hospitals/${hospital.id}/staff`) });
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<StaffMember | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => del(`/hospitals/${hospital.id}/staff/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: hk.staff(hospital.id) }); setRemoving(null); },
  });
  const removeError = remove.error instanceof ApiError && remove.error.code === 'LAST_ADMIN'
    ? new ApiError(409, 'LAST_ADMIN', 'A hospital must keep at least one administrator. Invite or promote another administrator first.')
    : remove.error instanceof ApiError && remove.error.code === 'SELF_REMOVAL'
      ? new ApiError(409, 'SELF_REMOVAL', 'You cannot remove your own access. Ask another administrator to do it.')
      : remove.error;

  const admins = (q.data ?? []).filter((s) => s.role === 'HOSPITAL_ADMIN').length;
  const noMfaAdmins = (q.data ?? []).filter((s) => s.role === 'HOSPITAL_ADMIN' && !s.mfa_enabled).length;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hospital.name} title="Staff"
        description="People who can sign in to this hospital’s portal. Access is per hospital; removing someone here does not affect their access elsewhere."
        actions={<Button icon={<UserPlus className="size-4" aria-hidden />} onClick={() => setInviting(true)}>Invite</Button>} />

      {noMfaAdmins > 0 && (
        <Alert tone="warning" title="Two-factor authentication recommended">
          {noMfaAdmins} administrator{noMfaAdmins === 1 ? ' has' : 's have'} not turned on two-factor authentication. Each person can enable it under Account security.
        </Alert>
      )}

      <Card>
        <CardHeader title={`${q.data?.length ?? 0} people`} subtitle={q.data ? `${admins} administrator${admins === 1 ? '' : 's'}` : undefined} />
        {q.isLoading ? <Spinner label="Loading staff" /> : q.error ? <div className="p-5"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>
          : !q.data?.length ? <EmptyState title="No staff yet" action={<Button size="sm" onClick={() => setInviting(true)}>Invite someone</Button>} /> : (
            <Table>
              <thead>
                <tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Two-factor</th><th scope="col">Access since</th><th scope="col"><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody>
                {q.data.map((s) => {
                  const me = s.user_id === user?.id;
                  return (
                    <tr key={s.assignment_id}>
                      <td>
                        <p className="font-medium">{s.full_name}{me && <span className="ml-1.5 text-xs font-normal text-[var(--text-faint)]">(you)</span>}</p>
                        <p className="text-xs text-[var(--text-muted)]">{s.email ?? '—'}</p>
                      </td>
                      <td><Badge tone={s.role === 'HOSPITAL_ADMIN' ? 'primary' : 'neutral'}>{ROLE_LABEL[s.role] ?? s.role}</Badge></td>
                      <td>
                        {s.status === 'ACTIVE' ? <Badge tone="success">Active</Badge>
                          : s.status === 'PENDING' ? <Badge tone="warning">Invitation pending</Badge>
                            : <Badge tone="neutral">{s.status.toLowerCase()}</Badge>}
                      </td>
                      <td>
                        {s.mfa_enabled
                          ? <span className="inline-flex items-center gap-1 text-sm text-[var(--stable-ink)]"><ShieldCheck className="size-4" aria-hidden />On</span>
                          : <span className="inline-flex items-center gap-1 text-sm text-[var(--text-muted)]"><ShieldOff className="size-4" aria-hidden />Off</span>}
                      </td>
                      <td className="whitespace-nowrap text-sm text-[var(--text-muted)]">{dateTime(s.granted_at)}</td>
                      <td className="text-right">
                        {!me && (
                          <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" aria-hidden />} aria-label={`Remove ${s.full_name}`}
                            onClick={() => { remove.reset(); setRemoving(s); }}>Remove</Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
      </Card>

      <InviteDialog open={inviting} onClose={() => setInviting(false)} hospitalId={hospital.id} />
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} title={`Remove ${removing?.full_name ?? ''}?`}
        confirmLabel="Remove access" loading={remove.isPending} error={removeError} onConfirm={() => removing && remove.mutate(removing.assignment_id)}>
        <p>{removing?.full_name} will immediately lose access to {hospital.name} in Prana AI. Their past actions remain in the audit log.</p>
      </ConfirmDialog>
    </div>
  );
}
