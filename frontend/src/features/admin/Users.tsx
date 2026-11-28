import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Lock, Search, ShieldCheck, ShieldOff, UserPlus, Users as UsersIcon, X } from 'lucide-react';
import { Alert, Badge, Button, Card, Dialog, EmptyState, ErrorState, Field, Input, PageHeader, Select, Spinner, Table } from '@/components/ui';
import { ApiError, del, get, post, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCatalogue, useDocumentTitle } from '@/lib/hooks';
import { dateTime, humanize, timeAgo } from '@/lib/format';
import type { Role } from '@/lib/types';
import { adminKeys, applyServerErrors, errorMessage } from './_parts/data';
import type { AdminUser, AdminUserRole, InviteResult } from './_parts/types';
import { AccountStatusChip, InviteLinkNotice, Pagination } from './_parts/ui';

const LIMIT = 25;
const ROLE_LABEL: Record<Role, string> = {
  PATIENT: 'Patient', HOSPITAL_ADMIN: 'Hospital admin', HOSPITAL_STAFF: 'Hospital staff',
  DISTRICT_AUTHORITY: 'District authority', STATE_AUTHORITY: 'State authority', PLATFORM_ADMIN: 'Platform admin',
};
const ROLE_TONE: Record<Role, 'neutral' | 'info' | 'primary' | 'warning' | 'success' | 'danger'> = {
  PATIENT: 'neutral', HOSPITAL_ADMIN: 'primary', HOSPITAL_STAFF: 'info', DISTRICT_AUTHORITY: 'warning', STATE_AUTHORITY: 'success', PLATFORM_ADMIN: 'danger',
};
const STATES = [{ code: 'JK', name: 'Jammu & Kashmir' }];

const roleLabel = (r: string) => ROLE_LABEL[r as Role] ?? humanize(r);
const scopeOf = (a: AdminUserRole) => a.hospital ?? a.district ?? (a.state_code ? STATES.find((s) => s.code === a.state_code)?.name ?? a.state_code : a.role === 'PLATFORM_ADMIN' ? 'All of platform' : null);

type ListResp = { total: number; items: AdminUser[] };

export default function Users() {
  useDocumentTitle('Users & roles');
  const { user: me } = useAuth();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const role = params.get('role') ?? '';
  const offset = Number(params.get('offset') ?? 0) || 0;
  const [search, setSearch] = useState(q);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [revoke, setRevoke] = useState<{ user: AdminUser; role: AdminUserRole } | null>(null);
  const [statusChange, setStatusChange] = useState<AdminUser | null>(null);

  const update = (patch: Record<string, string | number | null>) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v === null || v === '' ? next.delete(k) : next.set(k, String(v))));
    if (!('offset' in patch)) next.delete('offset');
    setParams(next, { replace: true });
  };
  useEffect(() => {
    if (search === q) return;
    const t = setTimeout(() => update({ q: search.trim() || null }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const listParams = { q: q || undefined, role: role || undefined, limit: LIMIT, offset };
  const list = useQuery({
    queryKey: adminKeys.userList(listParams),
    queryFn: () => get<ListResp>(`/admin/users${qs(listParams)}`),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader eyebrow="Platform administration" title="Users & roles"
        description="Search every account, review role scope and sign-in security, invite authorities and operators, revoke roles and disable accounts."
        actions={<Button icon={<UserPlus className="size-4" aria-hidden />} onClick={() => setInviteOpen(true)}>Invite authority or operator</Button>} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="w-full max-w-sm">
          <Field label="Search" htmlFor="u-search">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-faint)]" aria-hidden />
              <Input id="u-search" type="search" className="pl-9" placeholder="Name, email or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </Field>
        </div>
        <div className="w-56">
          <Field label="Role" htmlFor="u-role">
            <Select id="u-role" value={role} onChange={(e) => update({ role: e.target.value })}>
              <option value="">All roles</option>
              {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </Select>
          </Field>
        </div>
      </div>
      <Card>
        {list.isLoading ? <Spinner label="Loading users" />
          : list.isError ? <div className="p-5"><ErrorState error={list.error} onRetry={() => list.refetch()} /></div>
            : !list.data?.items.length ? <EmptyState title="No users match" icon={<UsersIcon className="size-8" aria-hidden />}>Try a different name, email, phone or role.</EmptyState> : (
              <>
                <Table className={list.isPlaceholderData ? 'opacity-60' : undefined}>
                  <thead><tr><th scope="col">Person</th><th scope="col">Roles & scope</th><th scope="col">MFA</th><th scope="col">Status</th><th scope="col">Last sign-in</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    {list.data.items.map((u) => {
                      const self = u.id === me?.id;
                      return (
                        <tr key={u.id} className="align-top">
                          <td>
                            <div className="font-medium text-[var(--text-main)]">{u.full_name}{self && <span className="ml-1.5 text-xs font-normal text-[var(--text-faint)]">(you)</span>}</div>
                            <div className="text-xs text-[var(--text-muted)]">{u.email ?? u.phone ?? '—'}</div>
                            {u.email && u.phone && <div className="text-xs text-[var(--text-faint)]">{u.phone}</div>}
                          </td>
                          <td>
                            {u.roles.length === 0 ? <span className="text-xs text-[var(--text-faint)]">No active roles</span> : (
                              <ul className="space-y-1">
                                {u.roles.map((a) => {
                                  const selfAdmin = self && a.role === 'PLATFORM_ADMIN';
                                  return (
                                    <li key={a.id} className="flex flex-wrap items-center gap-1.5">
                                      <Badge tone={ROLE_TONE[a.role as Role] ?? 'neutral'}>{roleLabel(a.role)}</Badge>
                                      {scopeOf(a) && <span className="text-xs text-[var(--text-muted)]">{scopeOf(a)}</span>}
                                      {a.role !== 'PATIENT' && (
                                        <button type="button" disabled={selfAdmin} onClick={() => setRevoke({ user: u, role: a })}
                                          title={selfAdmin ? 'You cannot revoke your own platform administrator role' : `Revoke ${roleLabel(a.role)}`}
                                          aria-label={`Revoke ${roleLabel(a.role)} role from ${u.full_name}`}
                                          className="rounded p-0.5 text-[var(--text-faint)] hover:bg-[var(--critical-soft)] hover:text-[var(--critical-ink)] disabled:cursor-not-allowed disabled:opacity-40">
                                          <X className="size-3.5" aria-hidden />
                                        </button>
                                      )}
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                          </td>
                          <td>{u.mfa_enabled ? <Badge tone="success" icon={<ShieldCheck className="size-3.5" aria-hidden />}>Enabled</Badge> : <Badge tone={u.roles.some((r) => r.role !== 'PATIENT') ? 'warning' : 'neutral'}>Not enabled</Badge>}</td>
                          <td><AccountStatusChip status={u.status} /></td>
                          <td className="whitespace-nowrap text-xs text-[var(--text-muted)]" title={u.last_login_at ? dateTime(u.last_login_at) : undefined}>{u.last_login_at ? timeAgo(u.last_login_at) : 'Never'}</td>
                          <td className="text-right">
                            <Button size="sm" variant={u.status === 'DISABLED' ? 'secondary' : 'ghost'} disabled={self}
                              title={self ? 'You cannot change your own account status' : undefined}
                              icon={u.status === 'DISABLED' ? <ShieldCheck className="size-4" aria-hidden /> : <Lock className="size-4" aria-hidden />}
                              onClick={() => setStatusChange(u)}>
                              {u.status === 'DISABLED' ? 'Enable' : 'Disable'}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
                <Pagination total={list.data.total} limit={LIMIT} offset={offset} onChange={(o) => update({ offset: o })} />
              </>
            )}
      </Card>
      <InviteDialog open={inviteOpen} onClose={() => setInviteOpen(false)} />
      <RevokeDialog target={revoke} onClose={() => setRevoke(null)} />
      <StatusDialog target={statusChange} onClose={() => setStatusChange(null)} />
    </>
  );
}

// ---------------------------------------------------------------- invite
const inviteSchema = z.object({
  full_name: z.string().trim().min(2, 'Enter the full name').max(160),
  email: z.string().trim().email('Enter a valid email address'),
  role: z.enum(['DISTRICT_AUTHORITY', 'STATE_AUTHORITY', 'PLATFORM_ADMIN']),
  district_code: z.string().optional(),
  state_code: z.string().optional(),
}).superRefine((v, ctx) => {
  if (v.role === 'DISTRICT_AUTHORITY' && !v.district_code) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['district_code'], message: 'Choose the district this authority covers' });
  if (v.role === 'STATE_AUTHORITY' && !v.state_code) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['state_code'], message: 'Choose the state' });
});
type InviteForm = z.infer<typeof inviteSchema>;

const ROLE_HELP: Record<InviteForm['role'], string> = {
  DISTRICT_AUTHORITY: 'Read-only aggregated analytics for one district: capacity, shortages, reporting health.',
  STATE_AUTHORITY: 'Read-only aggregated analytics for the whole state, including district comparison and exports.',
  PLATFORM_ADMIN: 'Full platform operations: hospital verification, users, integrations and the audit log. Grant sparingly.',
};

function InviteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const cat = useCatalogue();
  const [result, setResult] = useState<{ r: InviteResult; email: string } | null>(null);
  const form = useForm<InviteForm>({ resolver: zodResolver(inviteSchema), defaultValues: { full_name: '', email: '', role: 'DISTRICT_AUTHORITY', district_code: '', state_code: 'JK' } });
  const roleValue = form.watch('role');
  const m = useMutation({
    mutationFn: (v: InviteForm) => post<InviteResult>('/admin/users', {
      full_name: v.full_name, email: v.email, role: v.role,
      district_code: v.role === 'DISTRICT_AUTHORITY' ? v.district_code : null,
      state_code: v.role === 'STATE_AUTHORITY' ? v.state_code : null,
    }),
    onSuccess: (r, v) => { setResult({ r, email: v.email }); void qc.invalidateQueries({ queryKey: adminKeys.users }); },
    onError: (e) => { applyServerErrors(e, form.setError, ['full_name', 'email', 'role', 'district_code', 'state_code']); },
  });
  const close = () => { onClose(); setResult(null); form.reset(); m.reset(); };
  const err = form.formState.errors;
  return (
    <Dialog open={open} onClose={close} title="Invite authority or operator"
      footer={result ? <Button onClick={close}>Done</Button> : <>
        <Button variant="secondary" onClick={close}>Cancel</Button>
        <Button type="submit" form="invite-user-form" loading={m.isPending}>Send invitation</Button>
      </>}>
      {result ? <InviteLinkNotice url={result.r.invite_url} email={result.email} /> : (
        <form id="invite-user-form" className="space-y-4" noValidate onSubmit={form.handleSubmit((v) => m.mutate(v))}>
          <Field label="Full name" htmlFor="iu-name" required error={err.full_name?.message}>
            <Input id="iu-name" autoComplete="off" aria-invalid={!!err.full_name} {...form.register('full_name')} />
          </Field>
          <Field label="Official email" htmlFor="iu-email" required error={err.email?.message}>
            <Input id="iu-email" type="email" autoComplete="off" aria-invalid={!!err.email} {...form.register('email')} />
          </Field>
          <Field label="Role" htmlFor="iu-role" required error={err.role?.message} hint={ROLE_HELP[roleValue]}>
            <Select id="iu-role" {...form.register('role')}>
              <option value="DISTRICT_AUTHORITY">District authority</option>
              <option value="STATE_AUTHORITY">State authority</option>
              <option value="PLATFORM_ADMIN">Platform administrator</option>
            </Select>
          </Field>
          {roleValue === 'DISTRICT_AUTHORITY' && (
            <Field label="District" htmlFor="iu-district" required error={err.district_code?.message}>
              <Select id="iu-district" aria-invalid={!!err.district_code} {...form.register('district_code')}>
                <option value="">Choose a district</option>
                {(cat.data?.districts ?? []).map((d) => <option key={d.code} value={d.code}>{d.name}{d.division ? ` (${d.division})` : ''}</option>)}
              </Select>
            </Field>
          )}
          {roleValue === 'STATE_AUTHORITY' && (
            <Field label="State" htmlFor="iu-state" required error={err.state_code?.message}>
              <Select id="iu-state" {...form.register('state_code')}>
                {STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
              </Select>
            </Field>
          )}
          {roleValue === 'PLATFORM_ADMIN' && <Alert tone="warning">Platform administrators can verify hospitals, manage every account and read the full audit log.</Alert>}
          {m.isError && <Alert tone="danger" title="Invitation not sent">{errorMessage(m.error)}</Alert>}
        </form>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- revoke role
function RevokeDialog({ target, onClose }: { target: { user: AdminUser; role: AdminUserRole } | null; onClose: () => void }) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (id: string) => del<null>(`/admin/role-assignments/${id}`),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: adminKeys.users }); close(); },
  });
  const close = () => { onClose(); m.reset(); };
  const selfRevoke = m.error instanceof ApiError && m.error.code === 'SELF_REVOKE';
  return (
    <Dialog open={!!target} onClose={close} title="Revoke role"
      footer={<>
        <Button variant="secondary" onClick={close}>Cancel</Button>
        <Button variant="danger" loading={m.isPending} disabled={selfRevoke} icon={<ShieldOff className="size-4" aria-hidden />} onClick={() => target && m.mutate(target.role.id)}>Revoke role</Button>
      </>}>
      {target && (
        <div className="space-y-3 text-sm">
          <p>Remove <span className="font-semibold">{roleLabel(target.role.role)}</span>{scopeOf(target.role) ? <> for <span className="font-semibold">{scopeOf(target.role)}</span></> : null} from <span className="font-semibold">{target.user.full_name}</span>?</p>
          <p className="text-[var(--text-muted)]">Their active sessions are signed out immediately. Other roles they hold are unaffected. The change is recorded in the audit log.</p>
          {m.isError && <Alert tone="danger" title={selfRevoke ? 'You cannot revoke your own administrator role' : 'Role not revoked'}>{selfRevoke ? 'Ask another platform administrator to make this change.' : errorMessage(m.error)}</Alert>}
        </div>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- account status
function StatusDialog({ target, onClose }: { target: AdminUser | null; onClose: () => void }) {
  const qc = useQueryClient();
  const next = target?.status === 'DISABLED' ? 'ACTIVE' : 'DISABLED';
  const m = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => post<{ id: string; status: string }>(`/admin/users/${id}/status${qs({ status })}`),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: adminKeys.users }); close(); },
  });
  const close = () => { onClose(); m.reset(); };
  const selfStatus = m.error instanceof ApiError && m.error.code === 'SELF_STATUS';
  return (
    <Dialog open={!!target} onClose={close} title={next === 'DISABLED' ? 'Disable account' : 'Enable account'}
      footer={<>
        <Button variant="secondary" onClick={close}>Cancel</Button>
        <Button variant={next === 'DISABLED' ? 'danger' : 'primary'} loading={m.isPending} disabled={selfStatus} onClick={() => target && m.mutate({ id: target.id, status: next })}>
          {next === 'DISABLED' ? 'Disable account' : 'Enable account'}
        </Button>
      </>}>
      {target && (
        <div className="space-y-3 text-sm">
          {next === 'DISABLED'
            ? <p><span className="font-semibold">{target.full_name}</span> will be signed out everywhere and unable to sign in until re-enabled. Their roles are kept.</p>
            : <p><span className="font-semibold">{target.full_name}</span> will be able to sign in again with their existing roles.</p>}
          {m.isError && <Alert tone="danger" title={selfStatus ? 'You cannot change your own account status' : 'Status not changed'}>{selfStatus ? 'Ask another platform administrator.' : errorMessage(m.error)}</Alert>}
        </div>
      )}
    </Dialog>
  );
}
