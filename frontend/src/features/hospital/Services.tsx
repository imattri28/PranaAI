import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CircleSlash, Clock3, Pencil, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { del, post, put } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { useDocumentTitle, useLiveInvalidation } from '@/lib/hooks';
import type { HospitalService } from '@/lib/types';
import {
  Badge, Button, Card, CardHeader, Checkbox, Dialog, EmptyState, ErrorState, Field, Input, PageHeader, Select, Spinner,
  Table, Textarea,
} from '@/components/ui';
import { useHospital } from './context';
import { hk, k, useDepartments, useNames, useProfile, type Department } from './_parts/api';
import { ConfirmDialog, ReadOnlyNote, ServerError, applyServerErrors } from './_parts/ui';

const STATUS_OPTIONS = [
  { value: 'AVAILABLE', label: 'Available', hint: 'Running normally' },
  { value: 'LIMITED', label: 'Limited', hint: 'Running with restrictions, e.g. reduced hours or supplies' },
  { value: 'UNAVAILABLE', label: 'Unavailable', hint: 'Temporarily not provided' },
] as const;

function ServiceStatus({ status }: { status: HospitalService['status'] }) {
  if (status === 'AVAILABLE') return <Badge tone="success" icon={<CheckCircle2 className="size-3.5" aria-hidden />}>Available</Badge>;
  if (status === 'LIMITED') return <Badge tone="warning" icon={<TriangleAlert className="size-3.5" aria-hidden />}>Limited</Badge>;
  return <Badge tone="neutral" icon={<CircleSlash className="size-3.5" aria-hidden />}>Unavailable</Badge>;
}

// ---------------------------------------------------------------- service dialog
const serviceSchema = z.object({
  service_code: z.string().min(1, 'Choose a service'),
  status: z.enum(['AVAILABLE', 'LIMITED', 'UNAVAILABLE']),
  is_24x7: z.boolean(),
  notes: z.string().max(500, 'Keep notes under 500 characters'),
});
type ServiceForm = z.infer<typeof serviceSchema>;

function ServiceDialog({ open, onClose, hospitalId, existing, options }: {
  open: boolean; onClose: () => void; hospitalId: string; existing: HospitalService | null;
  options: { code: string; name: string; category: string }[];
}) {
  const qc = useQueryClient();
  const form = useForm<ServiceForm>({ resolver: zodResolver(serviceSchema) });
  const { register, handleSubmit, reset, setError, formState: { errors } } = form;
  useEffect(() => {
    if (open) {
      reset(existing
        ? { service_code: existing.service_code, status: existing.status, is_24x7: existing.is_24x7, notes: existing.notes ?? '' }
        : { service_code: options[0]?.code ?? '', status: 'AVAILABLE', is_24x7: false, notes: '' });
      save.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, existing]);
  const save = useMutation({
    mutationFn: (v: ServiceForm) => put(`/hospitals/${hospitalId}/services/${v.service_code}`,
      { status: v.status, is_24x7: v.is_24x7, notes: v.notes.trim() || null }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hk.profile(hospitalId) });
      qc.invalidateQueries({ queryKey: ['my-hospitals'] });
      onClose();
    },
    onError: (e) => applyServerErrors(e, setError, ['status', 'is_24x7', 'notes']),
  });
  const grouped = useMemo(() => {
    const m = new Map<string, typeof options>();
    options.forEach((o) => m.set(o.category, [...(m.get(o.category) ?? []), o]));
    return [...m.entries()];
  }, [options]);
  return (
    <Dialog open={open} onClose={onClose} title={existing ? `Update ${existing.name}` : 'Add a service'}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="service-form" loading={save.isPending} disabled={!existing && !options.length}>Save</Button>
      </>}>
      {!existing && options.length === 0 ? (
        <p className="text-sm text-[var(--text-muted)]">Every service in the catalogue is already listed for this hospital.</p>
      ) : (
        <form id="service-form" className="space-y-4" noValidate onSubmit={handleSubmit((v) => save.mutate(v))}>
          {!existing && (
            <Field label="Service" htmlFor="svc-code" required error={errors.service_code?.message}>
              <Select id="svc-code" {...register('service_code')}>
                {grouped.map(([cat, list]) => (
                  <optgroup key={cat} label={cat.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())}>
                    {list.map((o) => <option key={o.code} value={o.code}>{o.name}</option>)}
                  </optgroup>
                ))}
              </Select>
            </Field>
          )}
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">Status <span className="text-[var(--critical)]" aria-hidden>*</span></legend>
            {STATUS_OPTIONS.map((o) => (
              <label key={o.value} className="flex items-start gap-2.5 rounded-[var(--radius-sm)] border border-[var(--border)] p-2.5 text-sm has-[:checked]:border-[var(--primary)] has-[:checked]:bg-[var(--primary-light)]">
                <input type="radio" value={o.value} className="mt-0.5 accent-[var(--primary)]" {...register('status')} />
                <span><span className="font-medium">{o.label}</span><span className="block text-xs text-[var(--text-muted)]">{o.hint}</span></span>
              </label>
            ))}
          </fieldset>
          <Checkbox label="Provided 24 hours a day, 7 days a week" {...register('is_24x7')} />
          <Field label="Notes for patients and referrers" htmlFor="svc-notes" error={errors.notes?.message} hint="For example: “O-negative blood short” or “OPD only, 9 am–2 pm”.">
            <Textarea id="svc-notes" maxLength={500} {...register('notes')} />
          </Field>
          <ServerError error={save.error} />
        </form>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- department dialog
const PHONE = /^\+?[0-9][0-9 -]{6,18}$/;
const deptSchema = z.object({
  name: z.string().trim().min(2, 'Enter at least 2 characters').max(160),
  specialty_code: z.string().min(1, 'Choose a specialty'),
  phone: z.string().trim().refine((v) => v === '' || PHONE.test(v), 'Enter a valid phone number'),
  is_active: z.boolean(),
});
type DeptForm = z.infer<typeof deptSchema>;

function DepartmentDialog({ open, onClose, hospitalId, existing }: {
  open: boolean; onClose: () => void; hospitalId: string; existing: Department | null;
}) {
  const qc = useQueryClient();
  const names = useNames();
  const { register, handleSubmit, reset, setError, formState: { errors } } = useForm<DeptForm>({ resolver: zodResolver(deptSchema) });
  const save = useMutation({
    mutationFn: (v: DeptForm) => {
      const body = { name: v.name, specialty_code: v.specialty_code, phone: v.phone || null, is_active: v.is_active };
      return existing ? put(`/hospitals/${hospitalId}/departments/${existing.id}`, body) : post(`/hospitals/${hospitalId}/departments`, body);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: hk.departments(hospitalId) }); onClose(); },
    onError: (e) => applyServerErrors(e, setError, ['name', 'specialty_code', 'phone', 'is_active']),
  });
  useEffect(() => {
    if (open) {
      reset(existing
        ? { name: existing.name, specialty_code: existing.specialty_code, phone: existing.phone ?? '', is_active: existing.is_active }
        : { name: '', specialty_code: '', phone: '', is_active: true });
      save.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, existing]);
  return (
    <Dialog open={open} onClose={onClose} title={existing ? `Edit ${existing.name}` : 'Add a department'}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="dept-form" loading={save.isPending}>Save department</Button>
      </>}>
      <form id="dept-form" className="space-y-4" noValidate onSubmit={handleSubmit((v) => save.mutate(v))}>
        <Field label="Department name" htmlFor="dept-name" required error={errors.name?.message}>
          <Input id="dept-name" placeholder="e.g. Department of Cardiology" aria-invalid={!!errors.name} {...register('name')} />
        </Field>
        <Field label="Specialty" htmlFor="dept-spec" required error={errors.specialty_code?.message} hint="Used to match patients who need this specialty.">
          <Select id="dept-spec" aria-invalid={!!errors.specialty_code} {...register('specialty_code')}>
            <option value="">Choose a specialty…</option>
            {names.catalogue?.specialties.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label="Department phone" htmlFor="dept-phone" error={errors.phone?.message}>
          <Input id="dept-phone" type="tel" autoComplete="off" placeholder="+91…" aria-invalid={!!errors.phone} {...register('phone')} />
        </Field>
        <Checkbox label="Department is active" {...register('is_active')} />
        <ServerError error={save.error} />
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- page
export default function Services() {
  const { hospital, isAdmin } = useHospital();
  useDocumentTitle('Services & departments');
  const names = useNames();
  const qc = useQueryClient();
  const profile = useProfile(hospital.id);
  const departments = useDepartments(hospital.id);
  useLiveInvalidation(['service.updated'], [k(hk.profile(hospital.id))]);

  const [svcDialog, setSvcDialog] = useState<{ open: boolean; existing: HospitalService | null }>({ open: false, existing: null });
  const [removeSvc, setRemoveSvc] = useState<HospitalService | null>(null);
  const [deptDialog, setDeptDialog] = useState<{ open: boolean; existing: Department | null }>({ open: false, existing: null });

  const services = profile.data?.services ?? [];
  const available = useMemo(() => {
    const have = new Set(services.map((s) => s.service_code));
    return (names.catalogue?.service_types ?? []).filter((t) => !have.has(t.code));
  }, [services, names.catalogue]);

  const remove = useMutation({
    mutationFn: (code: string) => del(`/hospitals/${hospital.id}/services/${code}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hk.profile(hospital.id) });
      qc.invalidateQueries({ queryKey: ['my-hospitals'] });
      setRemoveSvc(null);
    },
  });

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hospital.name} title="Services & departments"
        description="Declare which clinical services you provide and their current status. Patients are only matched to services you list here."
        actions={!isAdmin ? <ReadOnlyNote /> : undefined} />

      <Card>
        <CardHeader title="Services and capabilities" subtitle={`${services.length} listed`}
          actions={isAdmin && <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setSvcDialog({ open: true, existing: null })} disabled={!names.catalogue}>Add service</Button>} />
        {profile.isLoading ? <Spinner label="Loading services" /> : profile.error ? <div className="p-5"><ErrorState error={profile.error} onRetry={() => profile.refetch()} /></div>
          : services.length === 0 ? (
            <EmptyState title="No services listed"
              action={isAdmin && <Button size="sm" onClick={() => setSvcDialog({ open: true, existing: null })}>Add your first service</Button>}>
              Add services such as the emergency department, blood bank or dialysis so patients can be matched correctly.
            </EmptyState>
          ) : (
            <Table>
              <thead>
                <tr>
                  <th scope="col">Service</th>
                  <th scope="col">Status</th>
                  <th scope="col">Hours</th>
                  <th scope="col">Notes</th>
                  <th scope="col">Updated</th>
                  {isAdmin && <th scope="col"><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {services.map((s) => (
                  <tr key={s.service_code}>
                    <td>
                      <p className="font-medium">{s.name}</p>
                      <p className="text-xs text-[var(--text-faint)]">{s.category.replace(/_/g, ' ').toLowerCase()}</p>
                    </td>
                    <td><ServiceStatus status={s.status} /></td>
                    <td>{s.is_24x7 ? <Badge tone="primary" icon={<Clock3 className="size-3.5" aria-hidden />}>24×7</Badge> : <span className="text-sm text-[var(--text-muted)]">Limited hours</span>}</td>
                    <td className="max-w-xs text-sm text-[var(--text-muted)]">{s.notes || '—'}</td>
                    <td className="whitespace-nowrap text-xs text-[var(--text-faint)]">{timeAgo(s.reported_at)}</td>
                    {isAdmin && (
                      <td>
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" aria-hidden />} onClick={() => setSvcDialog({ open: true, existing: s })}
                            aria-label={`Update ${s.name}`}>Update</Button>
                          <Button size="sm" variant="ghost" onClick={() => { remove.reset(); setRemoveSvc(s); }} aria-label={`Remove ${s.name}`} title="Remove">
                            <Trash2 className="size-3.5" aria-hidden />
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
      </Card>

      <Card>
        <CardHeader title="Departments" subtitle="Doctors and duty shifts can be assigned to a department."
          actions={isAdmin && <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setDeptDialog({ open: true, existing: null })}>Add department</Button>} />
        {departments.isLoading ? <Spinner label="Loading departments" /> : departments.error ? <div className="p-5"><ErrorState error={departments.error} onRetry={() => departments.refetch()} /></div>
          : !departments.data?.length ? (
            <EmptyState title="No departments yet"
              action={isAdmin && <Button size="sm" onClick={() => setDeptDialog({ open: true, existing: null })}>Add a department</Button>}>
              Departments are optional, but help organise your doctors and schedules.
            </EmptyState>
          ) : (
            <Table>
              <thead>
                <tr>
                  <th scope="col">Department</th>
                  <th scope="col">Specialty</th>
                  <th scope="col">Phone</th>
                  <th scope="col">Status</th>
                  {isAdmin && <th scope="col"><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {departments.data.map((d) => (
                  <tr key={d.id}>
                    <td className="font-medium">{d.name}</td>
                    <td>{names.specialty(d.specialty_code)}</td>
                    <td>{d.phone ? <a className="text-[var(--primary)] hover:underline" href={`tel:${d.phone}`}>{d.phone}</a> : '—'}</td>
                    <td>{d.is_active ? <Badge tone="success">Active</Badge> : <Badge tone="neutral">Inactive</Badge>}</td>
                    {isAdmin && (
                      <td className="text-right">
                        <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" aria-hidden />} onClick={() => setDeptDialog({ open: true, existing: d })}
                          aria-label={`Edit ${d.name}`}>Edit</Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
      </Card>

      {isAdmin && (
        <>
          <ServiceDialog open={svcDialog.open} existing={svcDialog.existing} onClose={() => setSvcDialog({ open: false, existing: null })}
            hospitalId={hospital.id} options={available} />
          <DepartmentDialog open={deptDialog.open} existing={deptDialog.existing} onClose={() => setDeptDialog({ open: false, existing: null })}
            hospitalId={hospital.id} />
          <ConfirmDialog open={!!removeSvc} onClose={() => setRemoveSvc(null)} title={`Remove ${removeSvc?.name ?? 'service'}?`}
            confirmLabel="Remove service" loading={remove.isPending} error={remove.error} onConfirm={() => removeSvc && remove.mutate(removeSvc.service_code)}>
            <p>Patients will no longer be matched to your hospital for this service. To show a temporary outage instead, set its status to “Unavailable”.</p>
          </ConfirmDialog>
        </>
      )}
    </div>
  );
}
