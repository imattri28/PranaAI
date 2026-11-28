import { useEffect, useState } from 'react';
import { useFieldArray, useForm, type Control, type FieldErrors, type UseFormRegister } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Building2, Clock, MapPin, Pencil, Phone, Plus, X } from 'lucide-react';
import { patch } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useDocumentTitle } from '@/lib/hooks';
import {
  Alert, Badge, Button, Card, CardHeader, Checkbox, DemoBadge, ErrorState, Field, Input, PageHeader, Spinner,
} from '@/components/ui';
import { useHospital } from './context';
import { hk, useProfile, type HospitalProfile } from './_parts/api';
import { KV, ReadOnlyNote, ServerError, VerificationBadge, applyServerErrors } from './_parts/ui';

const DAYS = [
  { key: 'mon', label: 'Monday' }, { key: 'tue', label: 'Tuesday' }, { key: 'wed', label: 'Wednesday' },
  { key: 'thu', label: 'Thursday' }, { key: 'fri', label: 'Friday' }, { key: 'sat', label: 'Saturday' }, { key: 'sun', label: 'Sunday' },
] as const;
const humanType = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

// ---------------------------------------------------------------- schema
const PHONE = /^\+?[0-9][0-9 -]{6,18}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const optional = (re: RegExp, msg: string) => z.string().trim().refine((v) => v === '' || re.test(v), msg);
const windowSchema = z.object({ start: z.string().regex(HHMM, 'Use HH:MM'), end: z.string().regex(HHMM, 'Use HH:MM') })
  .refine((w) => w.start < w.end, { message: 'Closing time must be after opening time', path: ['end'] });

const schema = z.object({
  name: z.string().trim().min(3, 'Enter at least 3 characters').max(200),
  address_line: z.string().trim().min(3, 'Enter the street address').max(300),
  city: z.string().trim().min(2, 'Enter the city or town').max(120),
  pincode: optional(/^[1-9][0-9]{5}$/, 'Enter a 6-digit PIN code'),
  phone: optional(PHONE, 'Enter a valid phone number'),
  emergency_phone: optional(PHONE, 'Enter a valid phone number'),
  email: z.string().trim().refine((v) => v === '' || z.string().email().safeParse(v).success, 'Enter a valid email address'),
  website: z.string().trim().max(300).refine((v) => v === '' || /^https?:\/\//.test(v), 'Start with https://'),
  is_24x7: z.boolean(),
  lat: z.coerce.number({ invalid_type_error: 'Enter a latitude' }).min(6, 'Must be within India (6 to 37.6)').max(37.6, 'Must be within India (6 to 37.6)'),
  lon: z.coerce.number({ invalid_type_error: 'Enter a longitude' }).min(68, 'Must be within India (68 to 97.5)').max(97.5, 'Must be within India (68 to 97.5)'),
  hours: z.array(z.object({ day: z.string(), windows: z.array(windowSchema) })),
});
type Form = z.infer<typeof schema>;
const FIELDS = ['name', 'address_line', 'city', 'pincode', 'phone', 'emergency_phone', 'email', 'website', 'is_24x7', 'location', 'operating_hours'] as const;

function toForm(h: HospitalProfile): Form {
  return {
    name: h.name, address_line: h.address_line, city: h.city, pincode: h.pincode ?? '', phone: h.phone ?? '',
    emergency_phone: h.emergency_phone ?? '', email: h.email ?? '', website: h.website ?? '', is_24x7: h.is_24x7,
    lat: h.location.lat, lon: h.location.lon,
    hours: DAYS.map((d) => ({ day: d.key, windows: (h.operating_hours?.[d.key] ?? []).map(([start, end]) => ({ start, end })) })),
  };
}

// ---------------------------------------------------------------- hours editor
function DayHours({ index, label, control, register, errors }: {
  index: number; label: string; control: Control<Form>; register: UseFormRegister<Form>; errors: FieldErrors<Form>;
}) {
  const { fields, append, remove } = useFieldArray({ control, name: `hours.${index}.windows` });
  const dayErrors = errors.hours?.[index]?.windows;
  return (
    <div className="grid gap-2 border-b border-[var(--border)] py-2.5 last:border-0 sm:grid-cols-[7rem_1fr]">
      <p className="pt-2 text-sm font-medium">{label}</p>
      <div className="space-y-2">
        {fields.length === 0 && <p className="pt-2 text-sm text-[var(--text-faint)]">Closed</p>}
        {fields.map((f, wi) => {
          const err = dayErrors?.[wi];
          return (
            <div key={f.id}>
              <div className="flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor={`h-${index}-${wi}-s`}>{label} opening time {wi + 1}</label>
                <Input id={`h-${index}-${wi}-s`} type="time" className="h-9 w-32" aria-invalid={!!err?.start} {...register(`hours.${index}.windows.${wi}.start`)} />
                <span className="text-sm text-[var(--text-faint)]">to</span>
                <label className="sr-only" htmlFor={`h-${index}-${wi}-e`}>{label} closing time {wi + 1}</label>
                <Input id={`h-${index}-${wi}-e`} type="time" className="h-9 w-32" aria-invalid={!!err?.end} {...register(`hours.${index}.windows.${wi}.end`)} />
                <Button type="button" size="sm" variant="ghost" onClick={() => remove(wi)} aria-label={`Remove ${label} window ${wi + 1}`}><X className="size-4" aria-hidden /></Button>
              </div>
              {(err?.start || err?.end) && <p role="alert" className="mt-1 text-xs text-[var(--critical-ink)]">{err?.end?.message ?? err?.start?.message}</p>}
            </div>
          );
        })}
        <Button type="button" size="sm" variant="ghost" icon={<Plus className="size-3.5" aria-hidden />}
          onClick={() => append(fields.length ? { start: '14:00', end: '18:00' } : { start: '09:00', end: '17:00' })}>
          {fields.length ? 'Add another window' : 'Add opening hours'}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- edit form
function ProfileForm({ h, onDone }: { h: HospitalProfile; onDone: (saved: boolean) => void }) {
  const qc = useQueryClient();
  const { register, handleSubmit, control, reset, setError, watch, getValues, formState: { errors, isDirty } } = useForm<Form>({
    resolver: zodResolver(schema), defaultValues: toForm(h),
  });
  useEffect(() => { reset(toForm(h)); }, [h, reset]);
  const save = useMutation({
    mutationFn: (v: Form) => {
      const hours: Record<string, [string, string][]> = {};
      v.hours.forEach((d) => { if (d.windows.length) hours[d.day] = d.windows.map((w) => [w.start, w.end]); });
      const n = (s: string) => (s.trim() === '' ? null : s.trim());
      return patch<HospitalProfile>(`/hospitals/${h.id}`, {
        name: v.name, address_line: v.address_line, city: v.city, pincode: n(v.pincode), phone: n(v.phone),
        emergency_phone: n(v.emergency_phone), email: n(v.email), website: n(v.website), is_24x7: v.is_24x7,
        location: { lat: v.lat, lon: v.lon }, operating_hours: Object.keys(hours).length ? hours : null,
      });
    },
    onSuccess: (res) => {
      qc.setQueryData(hk.profile(h.id), res);
      qc.invalidateQueries({ queryKey: ['my-hospitals'] });
      onDone(true);
    },
    onError: (e) => applyServerErrors(e, setError, FIELDS),
  });
  const is247 = watch('is_24x7');

  return (
    <form noValidate onSubmit={handleSubmit((v) => save.mutate(v))} className="space-y-6">
      <Card>
        <CardHeader title="Facility details" subtitle="Registration number, type, ownership and district are set during verification and can only be changed by Prana AI operations." />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="Hospital name" htmlFor="p-name" required error={errors.name?.message} hint="Changing the name is recorded in the audit log.">
              <Input id="p-name" aria-invalid={!!errors.name} {...register('name')} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Address" htmlFor="p-addr" required error={errors.address_line?.message}>
              <Input id="p-addr" autoComplete="street-address" aria-invalid={!!errors.address_line} {...register('address_line')} />
            </Field>
          </div>
          <Field label="City or town" htmlFor="p-city" required error={errors.city?.message}>
            <Input id="p-city" aria-invalid={!!errors.city} {...register('city')} />
          </Field>
          <Field label="PIN code" htmlFor="p-pin" error={errors.pincode?.message}>
            <Input id="p-pin" inputMode="numeric" maxLength={6} aria-invalid={!!errors.pincode} {...register('pincode')} />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader title="Contact" subtitle="Shown to patients on your public profile and after a request is confirmed." />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Main phone" htmlFor="p-phone" error={errors.phone?.message}>
            <Input id="p-phone" type="tel" aria-invalid={!!errors.phone} {...register('phone')} />
          </Field>
          <Field label="Emergency phone" htmlFor="p-ephone" error={errors.emergency_phone?.message} hint="Staffed around the clock if you run an emergency department.">
            <Input id="p-ephone" type="tel" aria-invalid={!!errors.emergency_phone} {...register('emergency_phone')} />
          </Field>
          <Field label="Email" htmlFor="p-email" error={errors.email?.message}>
            <Input id="p-email" type="email" aria-invalid={!!errors.email} {...register('email')} />
          </Field>
          <Field label="Website" htmlFor="p-web" error={errors.website?.message}>
            <Input id="p-web" type="url" placeholder="https://" aria-invalid={!!errors.website} {...register('website')} />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader title="Location" subtitle="Used to calculate distance and travel time for patients. Take the coordinates of the main entrance." />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Latitude" htmlFor="p-lat" required error={errors.lat?.message}>
            <Input id="p-lat" inputMode="decimal" aria-invalid={!!errors.lat} {...register('lat')} />
          </Field>
          <Field label="Longitude" htmlFor="p-lon" required error={errors.lon?.message}>
            <Input id="p-lon" inputMode="decimal" aria-invalid={!!errors.lon} {...register('lon')} />
          </Field>
          <p className="text-xs text-[var(--text-faint)] sm:col-span-2">
            <a className="font-medium text-[var(--primary)] hover:underline" target="_blank" rel="noreferrer"
              href={`https://www.openstreetmap.org/?mlat=${getValues('lat')}&mlon=${getValues('lon')}#map=17/${getValues('lat')}/${getValues('lon')}`}>
              Check the saved position on OpenStreetMap
            </a>{' '}(opens in a new tab)
          </p>
        </div>
      </Card>

      <Card>
        <CardHeader title="Opening hours" />
        <div className="space-y-3 p-5">
          <Checkbox label="Open 24 hours a day, 7 days a week" {...register('is_24x7')} />
          <p className="text-xs text-[var(--text-faint)]">{is247 ? 'Patients see “Open 24×7”. Add OPD hours below if you want to show them too.' : 'Add one or more windows per day; leave a day empty if closed.'}</p>
          <div>{DAYS.map((d, i) => <DayHours key={d.key} index={i} label={d.label} control={control} register={register} errors={errors} />)}</div>
        </div>
      </Card>

      <ServerError error={save.error} title="Profile not saved" />
      <div className="sticky bottom-0 -mx-4 flex flex-wrap justify-end gap-2 border-t border-[var(--border)] bg-[var(--bg-page)] px-4 py-3 lg:-mx-8 lg:px-8">
        <Button type="button" variant="secondary" onClick={() => { reset(toForm(h)); onDone(false); }}>Cancel</Button>
        <Button type="submit" loading={save.isPending} disabled={!isDirty}>Save profile</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- read-only view
function ProfileView({ h }: { h: HospitalProfile }) {
  const hours = h.operating_hours ?? {};
  const hasHours = Object.values(hours).some((w) => w.length);
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader title={<span className="inline-flex items-center gap-2"><Building2 className="size-4" aria-hidden />Facility</span>} />
        <dl className="grid gap-4 p-5 sm:grid-cols-2">
          <KV label="Name">{h.name}</KV>
          <KV label="Prana AI code"><span className="font-mono">{h.code}</span></KV>
          <KV label="Registration number">{h.registration_number || '—'}</KV>
          <KV label="Health Facility Registry ID">{h.hfr_id || '—'}</KV>
          <KV label="Type">{humanType(h.hospital_type)}</KV>
          <KV label="Ownership">{humanType(h.ownership)}</KV>
          <KV label="District">{h.district.name}{h.district.division ? `, ${h.district.division} division` : ''}</KV>
          <KV label="Verification">
            <span className="inline-flex flex-wrap items-center gap-1.5"><VerificationBadge status={h.verification_status} /><DemoBadge show={h.is_synthetic} /></span>
            {h.verified_at && <span className="mt-0.5 block text-xs text-[var(--text-faint)]">Verified {dateTime(h.verified_at)}</span>}
          </KV>
        </dl>
      </Card>
      <Card>
        <CardHeader title={<span className="inline-flex items-center gap-2"><Phone className="size-4" aria-hidden />Contact</span>} />
        <dl className="space-y-4 p-5">
          <KV label="Main phone">{h.phone ? <a className="text-[var(--primary)] hover:underline" href={`tel:${h.phone}`}>{h.phone}</a> : '—'}</KV>
          <KV label="Emergency phone">{h.emergency_phone ? <a className="font-semibold text-[var(--critical-ink)] hover:underline" href={`tel:${h.emergency_phone}`}>{h.emergency_phone}</a> : '—'}</KV>
          <KV label="Email">{h.email ? <a className="text-[var(--primary)] hover:underline" href={`mailto:${h.email}`}>{h.email}</a> : '—'}</KV>
          <KV label="Website">{h.website ? <a className="text-[var(--primary)] hover:underline" href={h.website} target="_blank" rel="noreferrer">{h.website}</a> : '—'}</KV>
        </dl>
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader title={<span className="inline-flex items-center gap-2"><MapPin className="size-4" aria-hidden />Address &amp; location</span>} />
        <dl className="grid gap-4 p-5 sm:grid-cols-2">
          <KV label="Address">{h.address_line}<br />{h.city}{h.pincode ? ` – ${h.pincode}` : ''}</KV>
          <KV label="Coordinates">
            <span className="font-mono tabular-nums">{h.location.lat.toFixed(5)}, {h.location.lon.toFixed(5)}</span>
            <a className="mt-0.5 block text-xs text-[var(--primary)] hover:underline" target="_blank" rel="noreferrer"
              href={`https://www.openstreetmap.org/?mlat=${h.location.lat}&mlon=${h.location.lon}#map=17/${h.location.lat}/${h.location.lon}`}>View on OpenStreetMap</a>
          </KV>
        </dl>
      </Card>
      <Card>
        <CardHeader title={<span className="inline-flex items-center gap-2"><Clock className="size-4" aria-hidden />Opening hours</span>} />
        <div className="space-y-3 p-5 text-sm">
          {h.is_24x7 && <Badge tone="primary">Open 24×7</Badge>}
          {hasHours ? (
            <dl className="space-y-1">
              {DAYS.map((d) => (
                <div key={d.key} className="flex justify-between gap-3">
                  <dt className="text-[var(--text-muted)]">{d.label}</dt>
                  <dd className="tabular-nums">{hours[d.key]?.length ? hours[d.key].map(([s, e]) => `${s}–${e}`).join(', ') : 'Closed'}</dd>
                </div>
              ))}
            </dl>
          ) : !h.is_24x7 && <p className="text-[var(--text-muted)]">No opening hours published.</p>}
        </div>
      </Card>
    </div>
  );
}

export default function Profile() {
  const { hospital, isAdmin } = useHospital();
  useDocumentTitle('Hospital profile');
  const q = useProfile(hospital.id);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (!saved) return; const t = setTimeout(() => setSaved(false), 5000); return () => clearTimeout(t); }, [saved]);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Hospital profile" title={q.data?.name ?? hospital.name}
        description="How your hospital appears to patients and authorities on Prana AI."
        actions={isAdmin ? (!editing && q.data && <Button icon={<Pencil className="size-4" aria-hidden />} onClick={() => { setEditing(true); setSaved(false); }}>Edit profile</Button>)
          : <ReadOnlyNote />} />
      <div aria-live="polite">{saved && <Alert tone="success">Profile saved.</Alert>}</div>
      {q.data?.is_synthetic && (
        <Alert tone="info" title="Demonstration hospital">This record is synthetic demo data and is not a real facility.</Alert>
      )}
      {q.isLoading ? <Spinner label="Loading profile" /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
        : q.data && (editing && isAdmin
          ? <ProfileForm h={q.data} onDone={(ok) => { setEditing(false); setSaved(ok); }} />
          : <ProfileView h={q.data} />)}
    </div>
  );
}
