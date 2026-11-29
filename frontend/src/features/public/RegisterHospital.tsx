import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Building2, CheckCircle2, Crosshair, FileCheck2, MapPin, UserRound } from 'lucide-react';
import { get, post } from '@/lib/api';
import { useCatalogue, useDocumentTitle } from '@/lib/hooks';
import { Alert, Button, Card, Checkbox, ErrorState, Field, Input, Select } from '@/components/ui';
import { DISTRICT_CENTROIDS } from '@/features/care/_parts/districts';
import { btn, Steps } from './_parts/content';
import { applyServerErrors, FormError } from './_parts/forms';
import { HOSPITAL_TYPES, OWNERSHIP_TYPES, ownershipLabel, typeLabel } from './_parts/labels';
import { LocationPicker } from './_parts/LocationPicker';

const PHONE = /^\+?[0-9][0-9 -]{6,18}$/;
const optPhone = z.string().trim().refine((v) => !v || PHONE.test(v), 'Enter a valid phone number, e.g. +91 194 2000000');
const coord = (min: number, max: number) => z.string().trim().min(1, 'Required — click the map or type it')
  .refine((v) => Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max, `Must be between ${min} and ${max}`);

const schema = z.object({
  hospital: z.object({
    name: z.string().trim().min(3, 'Enter the facility name').max(200),
    registration_number: z.string().trim().max(80),
    hospital_type: z.string().refine((v) => (HOSPITAL_TYPES as readonly string[]).includes(v), 'Choose the facility type'),
    ownership: z.string().refine((v) => (OWNERSHIP_TYPES as readonly string[]).includes(v), 'Choose the ownership'),
    address_line: z.string().trim().min(3, 'Enter the street address').max(300),
    city: z.string().trim().min(2, 'Enter the town or city').max(120),
    pincode: z.string().trim().refine((v) => !v || /^[1-9][0-9]{5}$/.test(v), 'PIN code must be 6 digits'),
    district_code: z.string().min(1, 'Choose the district'),
    location: z.object({ lat: coord(6, 37.6), lon: coord(68, 97.5) }),
    phone: optPhone,
    emergency_phone: optPhone,
    email: z.string().trim().refine((v) => !v || z.string().email().safeParse(v).success, 'Enter a valid email address'),
    website: z.string().trim().max(300).refine((v) => !v || /^https?:\/\/\S+$/.test(v), 'Start with https://'),
    is_24x7: z.boolean(),
  }),
  applicant: z.object({
    full_name: z.string().trim().min(2, 'Enter your full name').max(160),
    email: z.string().trim().email('Enter a valid email address'),
    phone: z.string().trim().min(10, 'Enter a phone number with at least 10 digits').max(16).refine((v) => PHONE.test(v), 'Enter a valid phone number'),
    designation: z.string().trim().min(2, 'Enter your role at the facility').max(120),
  }),
  declaration: z.boolean().refine((v) => v, 'You must confirm you are authorised to register this facility'),
});
type FormValues = z.infer<typeof schema>;

const FIELDS = [
  'hospital.name', 'hospital.registration_number', 'hospital.hospital_type', 'hospital.ownership', 'hospital.address_line',
  'hospital.city', 'hospital.pincode', 'hospital.district_code', 'hospital.location.lat', 'hospital.location.lon', 'hospital.phone',
  'hospital.emergency_phone', 'hospital.email', 'hospital.website', 'applicant.full_name', 'applicant.email', 'applicant.phone',
  'applicant.designation', 'declaration',
] as const;

interface RegistrationResult { hospital_id: string; code: string; verification_status: string; message: string }
interface Listing {
  id: string; name: string; facility_type: string; ownership: 'PUBLIC' | 'PRIVATE' | null; district: { code: string; name: string };
  address: string | null; phone: string | null; website: string | null; location: { lat: number; lon: number };
  source_ref: string; attribution: string; claim_status: 'CLAIMABLE' | 'PENDING' | 'LINKED';
}

const blank = (v: string) => (v.trim() ? v.trim() : null);

export default function RegisterHospital() {
  useDocumentTitle('Register a hospital');
  const catalogue = useCatalogue();
  const [params] = useSearchParams();
  const claimId = params.get('claim');
  const claim = useQuery({
    queryKey: ['directory', claimId], enabled: !!claimId, retry: false,
    queryFn: () => get<Listing>(`/directory/${claimId}`, { auth: false }),
  });
  const [extra, setExtra] = useState<string[]>([]);
  const [geoMsg, setGeoMsg] = useState<string | null>(null);

  const { register, handleSubmit, watch, setValue, setError, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      hospital: {
        name: '', registration_number: '', hospital_type: '', ownership: '', address_line: '', city: '', pincode: '',
        district_code: '', location: { lat: '', lon: '' }, phone: '', emergency_phone: '', email: '', website: '', is_24x7: false,
      },
      applicant: { full_name: '', email: '', phone: '', designation: '' },
      declaration: false,
    },
  });

  // Claiming an OpenStreetMap listing: prefill what the map knows; the applicant checks and completes the rest.
  useEffect(() => {
    const l = claim.data;
    if (!l || l.claim_status !== 'CLAIMABLE') return;
    const opts = { shouldDirty: true };
    setValue('hospital.name', l.name, opts);
    setValue('hospital.district_code', l.district.code, opts);
    setValue('hospital.location.lat', String(l.location.lat), opts);
    setValue('hospital.location.lon', String(l.location.lon), opts);
    if ((HOSPITAL_TYPES as readonly string[]).includes(l.facility_type)) setValue('hospital.hospital_type', l.facility_type, opts);
    if (l.ownership) setValue('hospital.ownership', l.ownership, opts);
    if (l.address) setValue('hospital.address_line', l.address.slice(0, 300), opts);
    if (l.phone) setValue('hospital.phone', l.phone, opts);
    if (l.website && /^https?:\/\//.test(l.website)) setValue('hospital.website', l.website, opts);
  }, [claim.data, setValue]);

  const lat = watch('hospital.location.lat');
  const lon = watch('hospital.location.lon');
  const districtCode = watch('hospital.district_code');
  const pin = useMemo(() => {
    const a = Number(lat); const b = Number(lon);
    return lat && lon && Number.isFinite(a) && Number.isFinite(b) && a >= 6 && a <= 37.6 && b >= 68 && b <= 97.5 ? { lat: a, lon: b } : null;
  }, [lat, lon]);
  const focus = useMemo(() => (DISTRICT_CENTROIDS[districtCode] ? { ...DISTRICT_CENTROIDS[districtCode], zoom: 11 } : null), [districtCode]);
  const outsideJK = pin && (pin.lat < 32.2 || pin.lat > 35.2 || pin.lon < 73.2 || pin.lon > 76.6);

  const setPin = (v: { lat: number; lon: number }) => {
    setValue('hospital.location.lat', String(v.lat), { shouldValidate: true, shouldDirty: true });
    setValue('hospital.location.lon', String(v.lon), { shouldValidate: true, shouldDirty: true });
  };

  const locateDevice = () => {
    if (!('geolocation' in navigator)) { setGeoMsg('This browser cannot share location. Click the map instead.'); return; }
    setGeoMsg('Getting this device’s location…');
    navigator.geolocation.getCurrentPosition(
      (p) => { setPin({ lat: +p.coords.latitude.toFixed(6), lon: +p.coords.longitude.toFixed(6) }); setGeoMsg('Location set from this device. Check the pin is on the facility entrance.'); },
      () => setGeoMsg('Could not get this device’s location. Click the map instead.'),
      { enableHighAccuracy: true, timeout: 20_000 },
    );
  };

  const submit = useMutation({
    mutationFn: (v: FormValues) => post<RegistrationResult>('/hospital-registrations', {
      hospital: {
        name: v.hospital.name.trim(),
        registration_number: blank(v.hospital.registration_number),
        hospital_type: v.hospital.hospital_type,
        ownership: v.hospital.ownership,
        address_line: v.hospital.address_line.trim(),
        city: v.hospital.city.trim(),
        pincode: blank(v.hospital.pincode),
        district_code: v.hospital.district_code,
        location: { lat: Number(v.hospital.location.lat), lon: Number(v.hospital.location.lon) },
        phone: blank(v.hospital.phone),
        emergency_phone: blank(v.hospital.emergency_phone),
        email: blank(v.hospital.email),
        website: blank(v.hospital.website),
        is_24x7: v.hospital.is_24x7,
      },
      applicant: {
        full_name: v.applicant.full_name.trim(), email: v.applicant.email.trim(),
        phone: v.applicant.phone.trim(), designation: v.applicant.designation.trim(),
      },
      declaration: v.declaration,
      directory_facility_id: claim.data?.claim_status === 'CLAIMABLE' ? claim.data.id : null,
    }, { auth: false }),
    onMutate: () => setExtra([]),
    onError: (err) => setExtra(applyServerErrors(err, setError, FIELDS)),
    onSuccess: () => window.scrollTo({ top: 0, behavior: 'smooth' }),
  });

  if (submit.isSuccess) {
    const r = submit.data;
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 sm:py-16">
        <Card className="p-6 sm:p-8" role="status">
          <CheckCircle2 className="size-10 text-[var(--stable)]" aria-hidden />
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-[var(--text-main)]">Application received</h1>
          <p className="mt-2 text-[var(--text-muted)]">{r.message}</p>
          <p className="mt-4 text-sm text-[var(--text-muted)]">Your application reference is <span className="font-mono font-semibold text-[var(--text-main)]">{r.code}</span>. Please keep it for any correspondence.</p>
          <h2 className="mb-4 mt-8 font-semibold text-[var(--text-main)]">What happens next</h2>
          <Steps items={[
            { title: 'Verification', body: 'The onboarding team checks the facility details, registration and the applicant’s authority. They may contact you for documents.' },
            { title: 'Invitation', body: 'Once verified, the applicant receives an email invitation to set a password for the hospital portal.' },
            { title: 'Secure the account', body: 'Administrators set up two-step verification with an authenticator app.' },
            { title: 'Start reporting', body: 'Add beds, equipment, services and doctors, invite staff, and keep figures up to date. Only then does the hospital appear to patients.' },
          ]} />
          <div className="mt-8 flex flex-wrap gap-2">
            <Link to="/" className={btn('primary')}>Back to home</Link>
            <Link to="/how-it-works" className={btn('secondary')}>How Prana AI works</Link>
          </div>
        </Card>
      </div>
    );
  }

  const e = errors;
  const districts = catalogue.data?.districts ?? [];

  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:py-16">
      <header className="mb-8">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--primary)]">For hospitals</p>
        <h1 className="text-3xl font-semibold tracking-tight text-[var(--text-main)]">Register your facility</h1>
        <p className="mt-3 text-[var(--text-muted)]">
          Government and private facilities in Jammu &amp; Kashmir can apply to join the Prana AI network. Joining is free. Applications are
          reviewed by the onboarding team before the facility is shown to patients. Fields marked <span className="text-[var(--critical)]">*</span> are required.
        </p>
      </header>

      {claimId && (
        <div className="mb-6">
          {claim.isPending ? <Alert tone="info">Loading the listing…</Alert>
            : claim.isError ? <Alert tone="warning">That listing was not found. You can still register the hospital below.</Alert>
              : claim.data.claim_status === 'CLAIMABLE' ? (
                <Alert tone="info" title={`Claiming “${claim.data.name}”`}>
                  We filled in what OpenStreetMap knows about this hospital ({claim.data.district.name} district). Check every field —
                  especially the map pin — and add the registration number. Our team verifies the facility before it appears as connected.
                  <span className="mt-1 block text-xs">Listing data {claim.data.attribution}.</span>
                </Alert>
              ) : claim.data.claim_status === 'PENDING' ? (
                <Alert tone="warning" title="An application for this hospital is already being reviewed">
                  If you are from this hospital and did not apply, please <Link to="/contact" className="underline">contact us</Link>.
                </Alert>
              ) : (
                <Alert tone="success" title="This hospital is already on Prana AI">
                  Ask its administrator to invite you as staff from the hospital portal.
                </Alert>
              )}
        </div>
      )}
      <form noValidate className="space-y-6" onSubmit={handleSubmit((v) => submit.mutate(v))}>
        <Card className="p-5 sm:p-6">
          <h2 className="mb-4 flex items-center gap-2 font-semibold text-[var(--text-main)]"><Building2 className="size-4 text-[var(--primary)]" aria-hidden />Facility</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Facility name" htmlFor="h-name" required error={e.hospital?.name?.message}>
                <Input id="h-name" aria-invalid={!!e.hospital?.name} {...register('hospital.name')} />
              </Field>
            </div>
            <Field label="Facility type" htmlFor="h-type" required error={e.hospital?.hospital_type?.message}>
              <Select id="h-type" aria-invalid={!!e.hospital?.hospital_type} {...register('hospital.hospital_type')}>
                <option value="">Select…</option>
                {HOSPITAL_TYPES.map((t) => <option key={t} value={t}>{typeLabel(t)}</option>)}
              </Select>
            </Field>
            <Field label="Ownership" htmlFor="h-own" required error={e.hospital?.ownership?.message}>
              <Select id="h-own" aria-invalid={!!e.hospital?.ownership} {...register('hospital.ownership')}>
                <option value="">Select…</option>
                {OWNERSHIP_TYPES.map((t) => <option key={t} value={t}>{ownershipLabel(t)}</option>)}
              </Select>
            </Field>
            <Field label="Registration number" htmlFor="h-reg" error={e.hospital?.registration_number?.message}
              hint="Clinical establishment or health department registration, if you have one.">
              <Input id="h-reg" {...register('hospital.registration_number')} />
            </Field>
            <div className="flex items-end pb-2">
              <Checkbox {...register('hospital.is_24x7')} label="Open 24 hours, 7 days a week" />
            </div>
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h2 className="mb-4 flex items-center gap-2 font-semibold text-[var(--text-main)]"><MapPin className="size-4 text-[var(--primary)]" aria-hidden />Address and location</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Street address" htmlFor="h-addr" required error={e.hospital?.address_line?.message}>
                <Input id="h-addr" autoComplete="street-address" aria-invalid={!!e.hospital?.address_line} {...register('hospital.address_line')} />
              </Field>
            </div>
            <Field label="Town / city" htmlFor="h-city" required error={e.hospital?.city?.message}>
              <Input id="h-city" aria-invalid={!!e.hospital?.city} {...register('hospital.city')} />
            </Field>
            <Field label="PIN code" htmlFor="h-pin" error={e.hospital?.pincode?.message}>
              <Input id="h-pin" inputMode="numeric" maxLength={6} autoComplete="postal-code" aria-invalid={!!e.hospital?.pincode} {...register('hospital.pincode')} />
            </Field>
            <div className="sm:col-span-2">
              <Field label="District" htmlFor="h-dist" required error={e.hospital?.district_code?.message}>
                {catalogue.isError ? <ErrorState error={catalogue.error} onRetry={() => catalogue.refetch()} /> : (
                  <Select id="h-dist" aria-invalid={!!e.hospital?.district_code} disabled={catalogue.isPending} {...register('hospital.district_code')}>
                    <option value="">{catalogue.isPending ? 'Loading districts…' : 'Select…'}</option>
                    {districts.map((d) => <option key={d.code} value={d.code}>{d.name}{d.division ? ` (${d.division})` : ''}</option>)}
                  </Select>
                )}
              </Field>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <p className="text-sm font-medium text-[var(--text-main)]">Exact location<span className="text-[var(--critical)]" aria-hidden> *</span></p>
              <p className="text-xs text-[var(--text-faint)]">Click the map on the facility’s main entrance, or type the coordinates. Patients’ distances and travel times are calculated from this point.</p>
              <LocationPicker value={pin} onChange={setPin} focus={focus} label="Map: click to set the facility location" />
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={locateDevice} icon={<Crosshair className="size-4" aria-hidden />}>I am at the facility — use this device’s location</Button>
                <span className="text-xs text-[var(--text-muted)]" aria-live="polite">{geoMsg}</span>
              </div>
            </div>
            <Field label="Latitude" htmlFor="h-lat" required error={e.hospital?.location?.lat?.message}>
              <Input id="h-lat" inputMode="decimal" placeholder="e.g. 34.0837" aria-invalid={!!e.hospital?.location?.lat} {...register('hospital.location.lat')} />
            </Field>
            <Field label="Longitude" htmlFor="h-lon" required error={e.hospital?.location?.lon?.message}>
              <Input id="h-lon" inputMode="decimal" placeholder="e.g. 74.7973" aria-invalid={!!e.hospital?.location?.lon} {...register('hospital.location.lon')} />
            </Field>
            {outsideJK && <div className="sm:col-span-2"><Alert tone="warning">This point appears to be outside Jammu &amp; Kashmir. Please check the location.</Alert></div>}
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h2 className="mb-1 flex items-center gap-2 font-semibold text-[var(--text-main)]"><Building2 className="size-4 text-[var(--primary)]" aria-hidden />Public contact details</h2>
          <p className="mb-4 text-xs text-[var(--text-faint)]">Shown to patients on your profile once the facility is verified.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Main phone" htmlFor="h-phone" error={e.hospital?.phone?.message}>
              <Input id="h-phone" type="tel" aria-invalid={!!e.hospital?.phone} {...register('hospital.phone')} />
            </Field>
            <Field label="Emergency / casualty phone" htmlFor="h-ephone" error={e.hospital?.emergency_phone?.message} hint="A line answered around the clock, if you have one.">
              <Input id="h-ephone" type="tel" aria-invalid={!!e.hospital?.emergency_phone} {...register('hospital.emergency_phone')} />
            </Field>
            <Field label="Email" htmlFor="h-email" error={e.hospital?.email?.message}>
              <Input id="h-email" type="email" aria-invalid={!!e.hospital?.email} {...register('hospital.email')} />
            </Field>
            <Field label="Website" htmlFor="h-web" error={e.hospital?.website?.message}>
              <Input id="h-web" type="url" placeholder="https://" aria-invalid={!!e.hospital?.website} {...register('hospital.website')} />
            </Field>
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h2 className="mb-1 flex items-center gap-2 font-semibold text-[var(--text-main)]"><UserRound className="size-4 text-[var(--primary)]" aria-hidden />About you</h2>
          <p className="mb-4 text-xs text-[var(--text-faint)]">The person responsible for this application. We use these details only to verify the facility and set up its administrator account — they are not shown publicly.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" htmlFor="a-name" required error={e.applicant?.full_name?.message}>
              <Input id="a-name" autoComplete="name" aria-invalid={!!e.applicant?.full_name} {...register('applicant.full_name')} />
            </Field>
            <Field label="Role at the facility" htmlFor="a-role" required error={e.applicant?.designation?.message}>
              <Input id="a-role" placeholder="e.g. Medical Superintendent" aria-invalid={!!e.applicant?.designation} {...register('applicant.designation')} />
            </Field>
            <Field label="Work email" htmlFor="a-email" required error={e.applicant?.email?.message} hint="Your administrator invitation will be sent here.">
              <Input id="a-email" type="email" autoComplete="email" aria-invalid={!!e.applicant?.email} {...register('applicant.email')} />
            </Field>
            <Field label="Phone" htmlFor="a-phone" required error={e.applicant?.phone?.message}>
              <Input id="a-phone" type="tel" autoComplete="tel" aria-invalid={!!e.applicant?.phone} {...register('applicant.phone')} />
            </Field>
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h2 className="mb-3 flex items-center gap-2 font-semibold text-[var(--text-main)]"><FileCheck2 className="size-4 text-[var(--primary)]" aria-hidden />Declaration</h2>
          <Checkbox {...register('declaration')} aria-invalid={!!e.declaration}
            label={<>I confirm that I am authorised to register this facility, that the information above is accurate, and that the facility will keep its reported availability up to date. I have read the <Link to="/terms" target="_blank" rel="noopener" className="text-[var(--primary)] underline">Terms of use</Link> and <Link to="/privacy" target="_blank" rel="noopener" className="text-[var(--primary)] underline">Privacy policy</Link>.</>} />
          {e.declaration && <p role="alert" className="mt-1 pl-6 text-xs text-[var(--critical-ink)]">{e.declaration.message}</p>}
        </Card>

        <div className="space-y-3" aria-live="polite">
          {submit.error && <FormError error={submit.error} extra={extra} />}
          {Object.keys(errors).length > 0 && !submit.error && <Alert tone="danger">Please correct the highlighted fields.</Alert>}
        </div>
        <Button type="submit" size="lg" loading={submit.isPending}>Submit application</Button>
      </form>
    </div>
  );
}
