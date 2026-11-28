import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck2, CalendarClock, Info, Link2, Pencil, Search, Trash2, UserPlus } from 'lucide-react';
import { ApiError, del, patch, post } from '@/lib/api';
import { time } from '@/lib/format';
import { useDocumentTitle, useLiveInvalidation } from '@/lib/hooks';
import type { DoctorRow } from '@/lib/types';
import {
  Alert, Badge, Button, Card, CardHeader, Dialog, EmptyState, ErrorState, Field, Input, PageHeader, Select, Spinner, Table,
} from '@/components/ui';
import { useHospital } from './context';
import { hk, k, useDepartments, useDoctors, useNames } from './_parts/api';
import { ConfirmDialog, ReadOnlyNote, ServerError, VerificationBadge, applyServerErrors } from './_parts/ui';

const STATUS_LABEL: Record<string, string> = {
  ON_DUTY: 'On duty', ON_CALL: 'On call', EMERGENCY_COVER: 'Emergency cover', LEAVE: 'On leave',
  UNAVAILABLE: 'Unavailable', NOT_SCHEDULED: 'Not scheduled',
};

/** Availability with the scheduled/confirmed distinction spelled out in words. */
function Availability({ a }: { a: DoctorRow['availability'] }) {
  const working = ['ON_DUTY', 'ON_CALL', 'EMERGENCY_COVER'].includes(a.status);
  if (!working) {
    return (
      <div>
        <Badge tone={a.status === 'NOT_SCHEDULED' ? 'neutral' : 'warning'}>{STATUS_LABEL[a.status] ?? a.status}</Badge>
        {a.until && <p className="mt-1 text-xs text-[var(--text-faint)]">until {time(a.until)}</p>}
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone={a.status === 'ON_CALL' ? 'info' : 'success'}>{STATUS_LABEL[a.status]}</Badge>
        {a.confirmed
          ? <Badge tone="success" icon={<CalendarCheck2 className="size-3.5" aria-hidden />}>Confirmed</Badge>
          : <Badge tone="neutral" icon={<CalendarClock className="size-3.5" aria-hidden />}>Scheduled only</Badge>}
      </div>
      {a.until && <p className="text-xs text-[var(--text-faint)]">until {time(a.until)}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- forms
const PHONE = /^\+?[0-9][0-9 -]{6,18}$/;
const optionalPhone = z.string().trim().max(20).refine((v) => v === '' || PHONE.test(v), 'Enter a valid phone number');
const optionalEmail = z.string().trim().refine((v) => v === '' || z.string().email().safeParse(v).success, 'Enter a valid email address');

const doctorSchema = z.object({
  full_name: z.string().trim().min(3, 'Enter the doctor’s full name').max(160),
  registration_number: z.string().trim().min(3, 'Enter the registration number').max(64)
    .regex(/^[A-Za-z0-9/\-. ]+$/, 'Use letters, numbers, spaces and / - . only'),
  registration_council: z.string().trim().max(80),
  specialty_code: z.string().min(1, 'Choose a specialty'),
  qualification: z.string().trim().max(200),
  phone: optionalPhone,
  email: optionalEmail,
  department_id: z.string(),
  designation: z.string().trim().max(120),
});
type DoctorForm = z.infer<typeof doctorSchema>;
const FIELDS = ['full_name', 'registration_number', 'registration_council', 'specialty_code', 'qualification', 'phone', 'email', 'department_id', 'designation'] as const;
const nul = (v: string) => (v.trim() === '' ? null : v.trim());

function DoctorDialog({ open, onClose, hospitalId, existing, onLinked }: {
  open: boolean; onClose: () => void; hospitalId: string; existing: DoctorRow | null; onLinked: (name: string) => void;
}) {
  const qc = useQueryClient();
  const names = useNames();
  const departments = useDepartments(hospitalId);
  const ownsProfile = !existing || existing.is_profile_owner !== false;
  const { register, handleSubmit, reset, setError, formState: { errors } } = useForm<DoctorForm>({ resolver: zodResolver(doctorSchema) });

  const save = useMutation({
    mutationFn: async (v: DoctorForm) => {
      if (!existing) {
        return post<{ id: string; created: boolean }>(`/hospitals/${hospitalId}/doctors`, {
          full_name: v.full_name, registration_number: v.registration_number, registration_council: nul(v.registration_council),
          specialty_code: v.specialty_code, qualification: nul(v.qualification), phone: nul(v.phone), email: nul(v.email),
          department_id: nul(v.department_id), designation: nul(v.designation),
        });
      }
      // Identity fields belong to the hospital that registered the doctor; others edit only their assignment.
      const body: Record<string, unknown> = { department_id: nul(v.department_id), designation: nul(v.designation) };
      if (ownsProfile) Object.assign(body, { full_name: v.full_name, specialty_code: v.specialty_code, qualification: nul(v.qualification), phone: nul(v.phone), email: nul(v.email) });
      await patch(`/hospitals/${hospitalId}/doctors/${existing.id}`, body);
      return { id: existing.id, created: true };
    },
    onSuccess: (res, v) => {
      qc.invalidateQueries({ queryKey: hk.doctors(hospitalId) });
      if (!existing && !res.created) onLinked(v.full_name);
      onClose();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'DOCTOR_EXISTS') {
        setError('registration_number', { type: 'server', message: 'This doctor is already listed at your hospital.' });
      } else if (e instanceof ApiError && e.code === 'SPECIALTY_UNKNOWN') {
        setError('specialty_code', { type: 'server', message: e.message });
      } else if (e instanceof ApiError && e.code === 'DEPARTMENT_INVALID') {
        setError('department_id', { type: 'server', message: e.message });
      } else applyServerErrors(e, setError, FIELDS);
    },
  });

  useEffect(() => {
    if (!open) return;
    save.reset();
    reset(existing ? {
      full_name: existing.full_name, registration_number: existing.registration_number ?? '', registration_council: existing.registration_council ?? '',
      specialty_code: existing.specialty_code, qualification: existing.qualification ?? '', phone: existing.phone ?? '', email: existing.email ?? '',
      department_id: existing.department_id ?? '', designation: existing.designation ?? '',
    } : {
      full_name: '', registration_number: '', registration_council: '', specialty_code: '', qualification: '', phone: '', email: '', department_id: '', designation: '',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, existing]);

  const ownedElsewhere = save.error instanceof ApiError && save.error.code === 'DOCTOR_PROFILE_OWNED_ELSEWHERE';
  const lockIdentity = !!existing && !ownsProfile;

  return (
    <Dialog open={open} onClose={onClose} wide title={existing ? `Edit ${existing.full_name}` : 'Add a doctor'}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="doctor-form" loading={save.isPending}>{existing ? 'Save changes' : 'Add doctor'}</Button>
      </>}>
      <form id="doctor-form" noValidate onSubmit={handleSubmit((v) => save.mutate(v))} className="space-y-5">
        {!existing && (
          <Alert tone="info">
            If this registration number is already in the Prana AI registry (for example, the doctor also works at another hospital),
            they are linked to your hospital instead of being created twice.
          </Alert>
        )}
        {lockIdentity && (
          <Alert tone="info" title="Profile managed by another hospital">
            This doctor was registered by another hospital, which maintains their name, specialty and contact details.
            You can change their department and designation here.
          </Alert>
        )}
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="sr-only">Professional registration</legend>
          <Field label="Full name" htmlFor="doc-name" required error={errors.full_name?.message}>
            <Input id="doc-name" placeholder="Dr …" disabled={lockIdentity} aria-invalid={!!errors.full_name} {...register('full_name')} />
          </Field>
          <Field label="Specialty" htmlFor="doc-spec" required error={errors.specialty_code?.message}>
            <Select id="doc-spec" disabled={lockIdentity} aria-invalid={!!errors.specialty_code} {...register('specialty_code')}>
              <option value="">Choose a specialty…</option>
              {names.catalogue?.specialties.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Registration number" htmlFor="doc-reg" required error={errors.registration_number?.message}
            hint={existing ? 'Registration cannot be changed. Remove and re-add the doctor if it was entered incorrectly.' : 'As issued by the medical council.'}>
            <Input id="doc-reg" disabled={!!existing} autoComplete="off" aria-invalid={!!errors.registration_number} {...register('registration_number')} />
          </Field>
          <Field label="Registration council" htmlFor="doc-council" error={errors.registration_council?.message} hint={existing ? undefined : 'Leave blank for J&K Medical Council.'}>
            <Input id="doc-council" disabled={!!existing} placeholder="J&K Medical Council" {...register('registration_council')} />
          </Field>
          <Field label="Qualification" htmlFor="doc-qual" error={errors.qualification?.message}>
            <Input id="doc-qual" placeholder="e.g. MBBS, MD (Medicine)" disabled={lockIdentity} {...register('qualification')} />
          </Field>
          <Field label="Phone" htmlFor="doc-phone" error={errors.phone?.message} hint="Visible to hospital staff only.">
            <Input id="doc-phone" type="tel" disabled={lockIdentity} aria-invalid={!!errors.phone} {...register('phone')} />
          </Field>
          <Field label="Email" htmlFor="doc-email" error={errors.email?.message} hint="Visible to hospital staff only.">
            <Input id="doc-email" type="email" disabled={lockIdentity} aria-invalid={!!errors.email} {...register('email')} />
          </Field>
        </fieldset>
        <fieldset className="grid gap-4 border-t border-[var(--border)] pt-4 sm:grid-cols-2">
          <legend className="sr-only">Role at this hospital</legend>
          <Field label="Department" htmlFor="doc-dept" error={errors.department_id?.message}
            hint={departments.data && !departments.data.length ? 'Add departments under Services & departments.' : undefined}>
            <Select id="doc-dept" {...register('department_id')}>
              <option value="">No department</option>
              {departments.data?.filter((d) => d.is_active || d.id === existing?.department_id).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </Field>
          <Field label="Designation" htmlFor="doc-desig" error={errors.designation?.message}>
            <Input id="doc-desig" placeholder="e.g. Consultant, Senior Resident" {...register('designation')} />
          </Field>
        </fieldset>
        {ownedElsewhere
          ? <Alert tone="warning" title="Profile managed by another hospital">{(save.error as ApiError).message}. Only department and designation can be changed here.</Alert>
          : <ServerError error={save.error && !(save.error instanceof ApiError && save.error.code === 'DOCTOR_EXISTS') ? save.error : null} />}
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- page
export default function Doctors() {
  const { hospital, isAdmin } = useHospital();
  useDocumentTitle('Doctors');
  const names = useNames();
  const qc = useQueryClient();
  const doctors = useDoctors(hospital.id);
  const departments = useDepartments(hospital.id);
  useLiveInvalidation(['schedule.updated'], [k(hk.doctors(hospital.id))]);

  const [search, setSearch] = useState('');
  const [specialty, setSpecialty] = useState('');
  const [dialog, setDialog] = useState<{ open: boolean; existing: DoctorRow | null }>({ open: false, existing: null });
  const [removing, setRemoving] = useState<DoctorRow | null>(null);
  const [linkedNotice, setLinkedNotice] = useState<string | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => del(`/hospitals/${hospital.id}/doctors/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hk.doctors(hospital.id) });
      qc.invalidateQueries({ queryKey: hk.shifts(hospital.id) });
      setRemoving(null);
    },
  });

  const deptName = useMemo(() => new Map(departments.data?.map((d) => [d.id, d.name]) ?? []), [departments.data]);
  const list = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (doctors.data ?? []).filter((d) => (!specialty || d.specialty_code === specialty)
      && (!s || d.full_name.toLowerCase().includes(s) || (d.registration_number ?? '').toLowerCase().includes(s)));
  }, [doctors.data, search, specialty]);
  const specialtiesPresent = useMemo(() => [...new Set((doctors.data ?? []).map((d) => d.specialty_code))], [doctors.data]);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hospital.name} title="Doctors"
        description="Your roster of registered doctors and who is working right now. Patients see a doctor as available only from the duty schedule."
        actions={isAdmin
          ? <Button icon={<UserPlus className="size-4" aria-hidden />} onClick={() => setDialog({ open: true, existing: null })}>Add doctor</Button>
          : <ReadOnlyNote>View only. Administrators manage the roster; you can confirm duty under Duty schedules.</ReadOnlyNote>} />

      {linkedNotice && (
        <Alert tone="success" title="Linked existing professional"
          action={<Button size="sm" variant="ghost" onClick={() => setLinkedNotice(null)}>Dismiss</Button>}>
          {linkedNotice} was already in the Prana AI registry, so we linked the existing professional record to your hospital rather than creating a duplicate.
        </Alert>
      )}

      <Card className="p-4">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-2 text-sm text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1.5"><Info className="size-4" aria-hidden /><strong className="text-[var(--text-main)]">Reading availability</strong></span>
          <span className="inline-flex items-center gap-1.5"><Badge tone="neutral" icon={<CalendarClock className="size-3.5" aria-hidden />}>Scheduled only</Badge> on the published roster, not yet confirmed</span>
          <span className="inline-flex items-center gap-1.5"><Badge tone="success" icon={<CalendarCheck2 className="size-3.5" aria-hidden />}>Confirmed</Badge> staff confirmed the doctor is actually working</span>
        </div>
      </Card>

      <Card>
        <CardHeader title={`${doctors.data?.length ?? 0} doctors`} actions={
          <div className="flex flex-wrap gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-[var(--text-faint)]" aria-hidden />
              <Input aria-label="Search by name or registration" placeholder="Search name or registration" className="h-9 w-56 pl-8"
                value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Select aria-label="Filter by specialty" className="h-9 w-48" value={specialty} onChange={(e) => setSpecialty(e.target.value)}>
              <option value="">All specialties</option>
              {specialtiesPresent.map((c) => <option key={c} value={c}>{names.specialty(c)}</option>)}
            </Select>
          </div>
        } />
        {doctors.isLoading ? <Spinner label="Loading roster" /> : doctors.error ? <div className="p-5"><ErrorState error={doctors.error} onRetry={() => doctors.refetch()} /></div>
          : !doctors.data?.length ? (
            <EmptyState title="No doctors on the roster"
              action={isAdmin && <Button size="sm" onClick={() => setDialog({ open: true, existing: null })}>Add a doctor</Button>}>
              Add doctors with their medical council registration number. You can also import a roster from CSV under Integrations.
            </EmptyState>
          ) : list.length === 0 ? (
            <EmptyState title="No doctors match" action={<Button size="sm" variant="secondary" onClick={() => { setSearch(''); setSpecialty(''); }}>Clear filters</Button>} />
          ) : (
            <Table className="[&_table]:min-w-[860px]">
              <thead>
                <tr>
                  <th scope="col">Doctor</th>
                  <th scope="col">Specialty &amp; role</th>
                  <th scope="col">Registration</th>
                  <th scope="col">Now</th>
                  {isAdmin && <th scope="col"><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {list.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <p className="font-medium">{d.full_name}</p>
                      {d.qualification && <p className="text-xs text-[var(--text-muted)]">{d.qualification}</p>}
                      {(d.phone || d.email) && (
                        <p className="text-xs text-[var(--text-faint)]">
                          {d.phone && <a className="hover:underline" href={`tel:${d.phone}`}>{d.phone}</a>}
                          {d.phone && d.email && ' · '}
                          {d.email && <a className="hover:underline" href={`mailto:${d.email}`}>{d.email}</a>}
                        </p>
                      )}
                    </td>
                    <td>
                      <p>{names.specialty(d.specialty_code)}</p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {[d.designation, d.department_id ? deptName.get(d.department_id) : null].filter(Boolean).join(' · ') || 'No department'}
                      </p>
                    </td>
                    <td>
                      <div className="space-y-1">
                        <p className="font-mono text-xs">{d.registration_number ?? '—'}</p>
                        <p className="text-xs text-[var(--text-faint)]">{d.registration_council}</p>
                        <VerificationBadge status={d.verification_status} />
                        {d.is_profile_owner === false && (
                          <p className="inline-flex items-center gap-1 text-xs text-[var(--text-faint)]"><Link2 className="size-3" aria-hidden />Linked from another hospital</p>
                        )}
                      </div>
                    </td>
                    <td><Availability a={d.availability} /></td>
                    {isAdmin && (
                      <td>
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" aria-hidden />} aria-label={`Edit ${d.full_name}`}
                            onClick={() => setDialog({ open: true, existing: d })}>Edit</Button>
                          <Button size="sm" variant="ghost" aria-label={`Remove ${d.full_name}`} title="Remove from hospital"
                            onClick={() => { remove.reset(); setRemoving(d); }}>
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

      {isAdmin && (
        <>
          <DoctorDialog open={dialog.open} existing={dialog.existing} hospitalId={hospital.id}
            onClose={() => setDialog({ open: false, existing: null })} onLinked={(n) => setLinkedNotice(n)} />
          <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} title={`Remove ${removing?.full_name ?? 'doctor'}?`}
            confirmLabel="Remove from hospital" loading={remove.isPending} error={remove.error} onConfirm={() => removing && remove.mutate(removing.id)}>
            <p>{removing?.full_name} will be removed from your roster. <strong>All of their future shifts at this hospital will be cancelled.</strong></p>
            <p>Their professional record stays in the registry, and other hospitals they work at are not affected.</p>
          </ConfirmDialog>
        </>
      )}
    </div>
  );
}
