import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, ChevronDown, Crosshair, IdCard, LocateFixed, MapPin, Search, ShieldCheck, Siren, Stethoscope, UserRound } from 'lucide-react';
import clsx from 'clsx';
import { get, patch, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCatalogue, useDocumentTitle } from '@/lib/hooks';
import type { Assessment } from '@/lib/types';
import { Alert, Badge, Button, Card, ErrorState, Field, Input, PageHeader, Select, Spinner, Textarea } from '@/components/ui';
import { FormError } from '@/features/public/_parts/forms';
import { EmergencyBanner } from './_parts/EmergencyBanner';
import { detectRedFlags, useRuleset } from './_parts/ruleset';
import { DISTRICT_CENTROIDS } from './_parts/districts';
import { DEFAULT_RADIUS, fromParams, RADIUS_OPTIONS, toParams } from './_parts/search';
import { DURATION_OPTIONS } from './_parts/AssessmentCard';
import { SymptomInput } from './_parts/SymptomInput';
import type { SpeechLanguage, SpeechResult } from './_parts/speech';
import { EmergencyCallPanel } from './_parts/EmergencyCallPanel';
import { markAutoplay } from './_parts/spokenReply';

type Origin = { lat: number; lon: number; place: string; district?: string };
type GeoState = 'idle' | 'explain' | 'locating' | 'error';
interface Profile { full_name: string; year_of_birth: number | null; gender: string | null; preferred_language: string }
interface AbhaStatus { available: boolean; mode: string; reason: string }

const THIS_YEAR = new Date().getFullYear();
const schema = z.object({
  full_name: z.string().trim().min(2, 'Enter your name').max(160),
  year_of_birth: z.string().refine((v) => !v || (/^\d{4}$/.test(v) && +v >= 1900 && +v <= THIS_YEAR), 'Enter a 4-digit year'),
  gender: z.string(),
  symptoms: z.string().trim().max(2000),
  duration: z.string(),
  severity: z.string(),
  medical_history: z.string().max(500),
  medications: z.string().max(500),
  allergies: z.string().max(500),
  need: z.string().max(40),
  radius: z.string(),
});
type FormValues = z.infer<typeof schema>;

export default function FindCare() {
  useDocumentTitle('Find care');
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const initial = useMemo(() => fromParams(params), [params]);
  const emergency = params.get('mode') === 'emergency';
  const setMode = (m: 'care' | 'emergency') => {
    const p = new URLSearchParams(params);
    if (m === 'emergency') p.set('mode', 'emergency'); else p.delete('mode');
    setParams(p, { replace: true });
  };
  const { user } = useAuth();
  const ruleset = useRuleset();
  const catalogue = useCatalogue();

  const profile = useQuery({ queryKey: ['patient', 'me'], queryFn: () => get<Profile>('/patients/me') });
  const abha = useQuery({ queryKey: ['patient', 'abha'], queryFn: () => get<AbhaStatus>('/patients/me/abha'), staleTime: 10 * 60_000 });
  const consents = useQuery({ queryKey: ['consents'], queryFn: () => get<{ purpose: string }[]>('/patients/me/consents') });
  const locationConsented = !!consents.data?.some((c) => c.purpose === 'LOCATION_FOR_SEARCH');

  const [origin, setOrigin] = useState<Origin | null>(initial ? { lat: initial.lat, lon: initial.lon, place: initial.place, district: initial.district } : null);
  const [geo, setGeo] = useState<GeoState>('idle');
  const [geoError, setGeoError] = useState<string | null>(null);
  const [originError, setOriginError] = useState<string | null>(null);
  const [editDetails, setEditDetails] = useState(false);
  const [showMedical, setShowMedical] = useState(false);
  const [language, setLanguage] = useState<SpeechLanguage>('en-IN');
  const [spoke, setSpoke] = useState(false);
  // Language the speech service detected; the spoken reply uses it.
  const [spokenLanguage, setSpokenLanguage] = useState<string | null>(null);
  const [translation, setTranslation] = useState<string | null>(null);
  const onSpoke = (r: SpeechResult) => {
    setSpoke(true);
    if (/^[a-z]{2}(-[A-Z]{2})?$/.test(r.language)) setSpokenLanguage(r.language);
    if (r.textEn) setTranslation((t) => (t ? `${t} ${r.textEn}` : r.textEn));
  };
  const locationRef = useRef<HTMLDivElement>(null);

  const { register, handleSubmit, watch, control, reset, getValues, setError, setValue, formState: { errors, dirtyFields } } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      full_name: '', year_of_birth: '', gender: '', symptoms: initial?.q ?? '', duration: '', severity: '',
      medical_history: '', medications: '', allergies: '', need: initial?.need ?? '', radius: String(initial?.radius ?? DEFAULT_RADIUS),
    },
  });

  // Prefill from the verified account and saved profile (never invented: empty stays empty).
  useEffect(() => {
    if (!profile.data) return;
    const p = profile.data;
    reset({ ...getValues(), full_name: p.full_name ?? '', year_of_birth: p.year_of_birth ? String(p.year_of_birth) : '', gender: p.gender ?? '' },
      { keepDirtyValues: true });
    if (p.preferred_language === 'hi') setLanguage('hi-IN');
    if (p.preferred_language === 'ur') setLanguage('ur-IN');
  }, [profile.data, reset, getValues]);

  const symptoms = watch('symptoms');
  const yob = watch('year_of_birth');
  // SAFETY: evaluated synchronously on every keystroke, before (and independent of) any request or model call.
  const flags = useMemo(() => detectRedFlags(`${symptoms}\n${translation ?? ''}`, ruleset.data), [symptoms, translation, ruleset.data]);
  const districts = (catalogue.data?.districts ?? []).filter((d) => DISTRICT_CENTROIDS[d.code]);
  const age = /^\d{4}$/.test(yob) ? THIS_YEAR - Number(yob) : null;

  const locate = () => {
    if (!('geolocation' in navigator)) { setGeo('error'); setGeoError('This browser cannot share location. Please choose your district instead.'); return; }
    setGeo('locating'); setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude: lat, longitude: lon } = pos.coords;
        if (lat < 6 || lat > 37.6 || lon < 68 || lon > 97.5) {
          setGeo('error'); setGeoError('Your location appears to be outside India. Prana AI covers hospitals in Jammu & Kashmir — please choose a district.');
          return;
        }
        setOrigin({ lat, lon, place: 'Your current location' }); setOriginError(null); setGeo('idle');
      },
      (err) => {
        setGeo('error');
        setGeoError(err.code === err.PERMISSION_DENIED
          ? 'Location permission was not given. You can choose your district instead, or allow location in your browser settings.'
          : 'We could not get your location. Please choose your district instead.');
      },
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 5 * 60_000 },
    );
  };
  const onDistrict = (code: string) => {
    const d = districts.find((x) => x.code === code);
    const c = DISTRICT_CENTROIDS[code];
    if (!d || !c) { setOrigin(null); return; }
    setOrigin({ ...c, place: `${d.name} district`, district: code }); setOriginError(null);
  };

  // Emergency mode: ask for location straight away (the browser prompts) and search a wider area.
  useEffect(() => {
    if (!emergency) return;
    setValue('radius', '150');
    if (!origin && geo === 'idle') locate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emergency]);

  const submit = useMutation({
    mutationFn: async (v: FormValues) => {
      if (emergency && v.symptoms.trim().length < 3) return null;  // no description: go straight to emergency care
      if (dirtyFields.full_name || dirtyFields.year_of_birth || dirtyFields.gender) {
        await patch('/patients/me', {
          full_name: v.full_name.trim(), year_of_birth: v.year_of_birth ? Number(v.year_of_birth) : null,
          ...(v.gender ? { gender: v.gender } : {}),
        });
        qc.invalidateQueries({ queryKey: ['patient', 'me'] });
      }
      return post<Assessment>('/triage/assessments', {
        symptoms_text: v.symptoms.trim(), input_mode: spoke ? 'SPEECH' : 'TEXT', language: (spoke && spokenLanguage) || language,
        translation_en: translation,
        duration: v.duration || null, severity: v.severity ? Number(v.severity) : null,
        age_years: v.year_of_birth ? THIS_YEAR - Number(v.year_of_birth) : null,
        medical_history: v.medical_history.trim() || null, medications: v.medications.trim() || null,
        allergies: v.allergies.trim() || null,
      }, { timeoutMs: 60_000 });
    },
    onSuccess: (a, v) => {
      if (a) qc.setQueryData(['assessment', a.id], a);
      if (a && spoke) markAutoplay(a.id);  // spoken intake: the results page reads the reply aloud once
      // In emergency mode the search is for emergency care unless a red flag points to a specific emergency need.
      const need = emergency
        ? (a?.decision.urgency === 'EMERGENCY' && a.decision.need ? a.decision.need.code : 'EMERGENCY_CARE')
        : v.need || a?.decision.need?.code || undefined;
      const search = toParams({ ...origin!, need, q: v.symptoms.trim().slice(0, 1000) || undefined, radius: Number(v.radius) || DEFAULT_RADIUS });
      if (a) search.set('assessment', a.id);
      if (emergency) search.set('mode', 'emergency');
      navigate(`/care/results?${search.toString()}`);
    },
  });

  const onSubmit = (v: FormValues) => {
    if (!emergency && v.symptoms.trim().length < 3) {
      setError('symptoms', { message: 'Describe what is happening, or tap one of the options' });
      return;
    }
    if (!origin) {
      setOriginError('Choose where you are so we can find hospitals near you.');
      locationRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    submit.mutate(v);
  };

  const p = profile.data;
  return (
    <div className="mx-auto max-w-2xl">
      <div role="tablist" aria-label="What do you need?" className="mb-5 grid grid-cols-2 gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-card)] p-1.5">
        <button type="button" role="tab" aria-selected={!emergency} onClick={() => setMode('care')}
          className={clsx('flex items-center justify-center gap-2 rounded-[var(--radius-sm)] px-3 py-2.5 text-sm font-semibold',
            !emergency ? 'bg-[var(--primary)] text-white shadow-sm' : 'text-[var(--text-muted)] hover:bg-[var(--bg-card-subtle)]')}>
          <Stethoscope className="size-4" aria-hidden />I need care
        </button>
        <button type="button" role="tab" aria-selected={emergency} onClick={() => setMode('emergency')}
          className={clsx('flex items-center justify-center gap-2 rounded-[var(--radius-sm)] px-3 py-2.5 text-sm font-semibold',
            emergency ? 'bg-[var(--critical)] text-white shadow-sm' : 'text-[var(--critical-ink)] hover:bg-[var(--critical-soft)]')}>
          <Siren className="size-4" aria-hidden />Emergency — help now
        </button>
      </div>

      {emergency ? (
        <div className="mb-5 space-y-3">
          <EmergencyCallPanel />
          <p className="text-sm text-[var(--text-muted)]">While you wait or travel: we find the nearest emergency departments by road. Say or type what happened (optional) so the hospital can prepare.</p>
        </div>
      ) : (
        <PageHeader eyebrow="Find care" title="Tell us what is happening"
          description="Type or speak your symptoms. We check for emergency warning signs straight away, organise what you said for the hospital, and suggest hospitals near you with road routes. Prana AI does not diagnose." />
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-5" noValidate>
        {/* 1. Patient details (prefilled) */}
        <Card className={clsx('p-5', emergency && 'order-3')}>
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-main)]"><UserRound className="size-4 text-[var(--primary)]" aria-hidden />Your details</h2>
              {p && <button type="button" className="text-sm font-medium text-[var(--primary)] hover:underline" onClick={() => setEditDetails((x) => !x)}>{editDetails ? 'Done' : 'Edit'}</button>}
            </div>
            {profile.isPending ? <Spinner label="Loading your profile" /> : profile.isError ? <ErrorState error={profile.error} onRetry={() => profile.refetch()} /> : (
              <>
                <dl className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-medium text-[var(--text-faint)]">{user?.phone ? 'Mobile number' : 'Signed in as'}</dt>
                    <dd className="flex flex-wrap items-center gap-1.5 font-medium">
                      {user?.phone ?? user?.email ?? '—'}
                      {(user?.phone || user?.email) && <Badge tone="success" icon={<BadgeCheck className="size-3.5" aria-hidden />}>{user?.phone ? 'Verified by OTP' : 'Verified email'}</Badge>}
                    </dd>
                    {!user?.phone && <dd className="mt-0.5 text-xs text-[var(--text-muted)]">You will add a phone number for the hospital when you send a request.</dd>}
                  </div>
                  {!editDetails && (
                    <>
                      <div><dt className="text-xs font-medium text-[var(--text-faint)]">Name <span className="font-normal">(from your profile)</span></dt><dd className="font-medium">{watch('full_name') || '—'}</dd></div>
                      <div><dt className="text-xs font-medium text-[var(--text-faint)]">Age</dt><dd>{age !== null ? `about ${age} years` : <button type="button" className="text-[var(--primary)] underline" onClick={() => setEditDetails(true)}>Add year of birth</button>}</dd></div>
                      <div><dt className="text-xs font-medium text-[var(--text-faint)]">Gender</dt><dd>{watch('gender') ? watch('gender').toLowerCase() : 'Not given'}</dd></div>
                    </>
                  )}
                </dl>
                {editDetails && (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Name" htmlFor="full_name" required error={errors.full_name?.message}>
                      <Input id="full_name" autoComplete="name" aria-invalid={!!errors.full_name} {...register('full_name')} />
                    </Field>
                    <Field label="Year of birth" htmlFor="yob" error={errors.year_of_birth?.message}>
                      <Input id="yob" inputMode="numeric" maxLength={4} placeholder="e.g. 1985" aria-invalid={!!errors.year_of_birth} {...register('year_of_birth')} />
                    </Field>
                    <Field label="Gender" htmlFor="gender">
                      <Select id="gender" {...register('gender')}>
                        <option value="">Prefer not to say</option>
                        <option value="FEMALE">Female</option><option value="MALE">Male</option><option value="OTHER">Other</option>
                      </Select>
                    </Field>
                  </div>
                )}
                {errors.full_name && !editDetails && <p role="alert" className="text-xs text-[var(--critical-ink)]">{errors.full_name.message} <button type="button" className="underline" onClick={() => setEditDetails(true)}>Edit</button></p>}
                <div className="flex items-start gap-2 rounded-[var(--radius-sm)] border border-dashed border-[var(--border)] p-3 text-sm">
                  <IdCard className="mt-0.5 size-4 shrink-0 text-[var(--text-faint)]" aria-hidden />
                  <div>
                    <p className="font-medium text-[var(--text-main)]">ABHA (Ayushman Bharat Health Account)</p>
                    <p className="text-[var(--text-muted)]">{abha.isPending ? 'Checking…' : abha.data?.reason ?? 'ABHA linking is not available right now.'}</p>
                  </div>
                </div>
                <p className="text-xs text-[var(--text-faint)]">Saved details are shared with a hospital only when you send it a request. Changes here update your <Link to="/care/profile" className="underline">profile</Link>.</p>
              </>
            )}
          </div>
        </Card>

        {/* 2. Symptoms: the red-flag check must be visible while typing or speaking */}
        <Card className={clsx('p-5', emergency && 'order-2')}>
          <div className="space-y-4">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-main)]"><Stethoscope className="size-4 text-[var(--primary)]" aria-hidden />What is happening?{emergency && <span className="text-xs font-normal text-[var(--text-faint)]">(optional)</span>}</h2>
            <Field label="Describe the symptoms in your own words" htmlFor="symptoms" required={!emergency} error={errors.symptoms?.message}
              hint="Type in English, Hindi, Urdu, Punjabi or Hinglish, or use the microphone to speak (English, Hindi or Urdu). We reply in the same language.">
              <Controller name="symptoms" control={control} render={({ field }) => (
                <SymptomInput id="symptoms" value={field.value} onChange={field.onChange} language={language} onLanguage={setLanguage}
                  onSpoke={onSpoke} describedBy="symptom-check" invalid={!!errors.symptoms} showChips={!emergency || !field.value} />
              )} />
            </Field>
            <div id="symptom-check" aria-live="assertive">
              {flags.length > 0 && (
                <EmergencyBanner title="This may be an emergency" messages={flags.map((f) => f.message)} mentalHealth={flags.some((f) => f.code === 'SUICIDE_RISK')} compact={emergency} />
              )}
              {translation && <p className="mt-2 text-xs text-[var(--text-muted)]">English translation of what you said (used for the safety check): “{translation}”</p>}
            </div>
            {ruleset.isError && <Alert tone="warning" title="Using a basic emergency check">We could not load the full symptom rules. If you are unsure whether it is an emergency, call 112 or 108.</Alert>}
            <div className={clsx('grid gap-3 sm:grid-cols-2', emergency && 'hidden')}>
              <Field label="Since when?" htmlFor="duration">
                <Select id="duration" {...register('duration')}>
                  <option value="">Not sure</option>
                  {DURATION_OPTIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </Select>
              </Field>
              <Field label="How bad is it? (1 = mild, 10 = worst)" htmlFor="severity">
                <Select id="severity" {...register('severity')}>
                  <option value="">Not sure</option>
                  {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}{n === 1 ? ' — mild' : n === 10 ? ' — worst ever' : ''}</option>)}
                </Select>
              </Field>
            </div>
            <button type="button" aria-expanded={showMedical} onClick={() => setShowMedical((x) => !x)} hidden={emergency}
              className="flex items-center gap-1.5 text-sm font-medium text-[var(--primary)]">
              <ChevronDown className={`size-4 transition-transform ${showMedical ? 'rotate-180' : ''}`} aria-hidden />
              Add medical history, medicines and allergies (optional)
            </button>
            {showMedical && (
              <div className="grid gap-3">
                <Field label="Relevant medical history" htmlFor="medical_history" error={errors.medical_history?.message} hint="For example: diabetes, heart problem, pregnant, recent surgery.">
                  <Textarea id="medical_history" rows={2} maxLength={500} {...register('medical_history')} />
                </Field>
                <Field label="Medicines you take" htmlFor="medications" error={errors.medications?.message}>
                  <Textarea id="medications" rows={2} maxLength={500} {...register('medications')} />
                </Field>
                <Field label="Allergies" htmlFor="allergies" error={errors.allergies?.message}>
                  <Input id="allergies" maxLength={500} {...register('allergies')} />
                </Field>
              </div>
            )}
            {ruleset.data && !emergency && (
              <Field label="Already know the type of care you need? (optional)" htmlFor="need" hint="Leave as it is and we will work it out from your description.">
                <Select id="need" {...register('need')}>
                  <option value="">Work it out from my description</option>
                  {ruleset.data.needs.map((n) => <option key={n.code} value={n.code}>{n.label}</option>)}
                </Select>
              </Field>
            )}
          </div>
        </Card>

        {/* 3. Location */}
        <Card className={clsx('p-5', emergency && 'order-1')}>
          <div ref={locationRef} className="space-y-4">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-main)]"><MapPin className="size-4 text-[var(--primary)]" aria-hidden />Where are you?</h2>
            <div aria-live="polite" className="space-y-3">
              {origin && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[color-mix(in_srgb,var(--primary)_30%,transparent)] bg-[var(--primary-light)] px-3 py-2.5 text-sm text-[var(--primary-ink)]">
                  <span className="flex items-center gap-2"><LocateFixed className="size-4" aria-hidden />Searching from <strong>{origin.place}</strong>{origin.district && ' (approximate)'}</span>
                  <button type="button" className="text-xs font-medium underline underline-offset-2" onClick={() => setOrigin(null)}>Change</button>
                </div>
              )}
              {originError && <Alert tone="danger">{originError}</Alert>}
            </div>
            {!origin && (
              <>
                {geo === 'explain' ? (
                  <div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-card-subtle)] p-4 text-sm">
                    <p className="flex items-center gap-2 font-medium text-[var(--text-main)]"><ShieldCheck className="size-4 text-[var(--primary)]" aria-hidden />Share your location for this search?</p>
                    <p className="mt-1 text-[var(--text-muted)]">Your browser will ask for permission. Your location is used only to rank nearby hospitals. It is not saved to your profile or shared with hospitals.</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button type="button" onClick={locate} icon={<Crosshair className="size-4" aria-hidden />}>Allow and use my location</Button>
                      <Button type="button" variant="ghost" onClick={() => setGeo('idle')}>Not now</Button>
                    </div>
                  </div>
                ) : (
                  <Button type="button" variant="secondary" className="w-full sm:w-auto" loading={geo === 'locating'} icon={<Crosshair className="size-4" aria-hidden />}
                    onClick={() => (locationConsented ? locate() : setGeo('explain'))}>
                    {geo === 'locating' ? 'Getting your location' : 'Use my current location'}
                  </Button>
                )}
                {geo === 'error' && geoError && <Alert tone="warning">{geoError}</Alert>}
                <div className="flex items-center gap-3 text-xs uppercase tracking-wide text-[var(--text-faint)]"><span className="h-px flex-1 bg-[var(--border)]" />or<span className="h-px flex-1 bg-[var(--border)]" /></div>
                <Field label="Choose your district" htmlFor="district" hint="We search from the district headquarters, so distances are approximate.">
                  {catalogue.isError ? <ErrorState error={catalogue.error} onRetry={() => catalogue.refetch()} /> : (
                    <Select id="district" defaultValue="" onChange={(e) => onDistrict(e.target.value)} disabled={catalogue.isPending}>
                      <option value="">{catalogue.isPending ? 'Loading districts…' : 'Select a district'}</option>
                      {['Jammu', 'Kashmir'].map((div) => (
                        <optgroup key={div} label={`${div} division`}>
                          {districts.filter((d) => d.division === div).map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
                        </optgroup>
                      ))}
                      {districts.some((d) => d.division !== 'Jammu' && d.division !== 'Kashmir') && (
                        <optgroup label="Other">{districts.filter((d) => d.division !== 'Jammu' && d.division !== 'Kashmir').map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}</optgroup>
                      )}
                    </Select>
                  )}
                </Field>
              </>
            )}
            <Field label="Search within" htmlFor="radius">
              <Select id="radius" {...register('radius')}>{RADIUS_OPTIONS.map((r) => <option key={r} value={r}>{r} km</option>)}</Select>
            </Field>
          </div>
        </Card>

        <div className="order-4 sticky bottom-16 z-10 -mx-4 border-t border-[var(--border)] bg-[color-mix(in_srgb,var(--bg-page)_92%,transparent)] px-4 py-3 backdrop-blur md:static md:mx-0 md:border-0 md:bg-transparent md:p-0">
          <div aria-live="polite">{submit.error && <div className="mb-3"><FormError error={submit.error} /></div>}</div>
          <Button type="submit" size="lg" variant={emergency ? 'danger' : 'primary'} className="w-full" loading={submit.isPending}
            icon={emergency ? <Siren className="size-5" aria-hidden /> : <Search className="size-5" aria-hidden />}>
            {submit.isPending ? 'Checking your symptoms' : emergency ? 'Find nearest emergency care' : 'Check symptoms and find hospitals'}
          </Button>
          <p className="mt-2 text-center text-xs text-[var(--text-faint)]">Results use hospital-reported data that may be out of date. Nothing is booked until a hospital confirms.</p>
        </div>
      </form>
    </div>
  );
}
