import { useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useForm, type UseFormRegister } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery } from '@tanstack/react-query';
import { Crosshair, LocateFixed, MapPin, Search, ShieldCheck } from 'lucide-react';
import { get } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCatalogue, useDocumentTitle } from '@/lib/hooks';
import type { Ruleset } from '@/lib/types';
import { Alert, Button, Card, ErrorState, Field, PageHeader, Select, Spinner, Textarea } from '@/components/ui';
import { EmergencyBanner } from './_parts/EmergencyBanner';
import { detectRedFlags, useRuleset } from './_parts/ruleset';
import { DISTRICT_CENTROIDS } from './_parts/districts';
import { DEFAULT_RADIUS, fromParams, RADIUS_OPTIONS, toParams } from './_parts/search';

type Origin = { lat: number; lon: number; place: string; district?: string };
type GeoState = 'idle' | 'explain' | 'locating' | 'error';

const schema = z.object({
  need: z.string().max(40),
  symptoms: z.string().max(1000, 'Please keep the description under 1000 characters'),
  radius: z.string(),
});
type FormValues = z.infer<typeof schema>;

const GROUPS: { urgency: string; title: string; hint: string }[] = [
  { urgency: 'EMERGENCY', title: 'Emergencies', hint: 'If this is happening now, call 112 or 108 first.' },
  { urgency: 'URGENT', title: 'Urgent care', hint: 'Needs care soon, usually the same day.' },
  { urgency: 'ROUTINE', title: 'Routine care', hint: 'Check-ups and non-emergency illness.' },
];

export default function FindCare() {
  useDocumentTitle('Find care');
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const initial = useMemo(() => fromParams(params), [params]);
  const { user, hasRole } = useAuth();
  const ruleset = useRuleset();
  const catalogue = useCatalogue();

  // Patients who recorded LOCATION_FOR_SEARCH consent skip the in-app explanation (the browser still asks).
  const isPatient = !!user && hasRole('PATIENT');
  const consents = useQuery({
    queryKey: ['consents'], enabled: isPatient,
    queryFn: () => get<{ purpose: string }[]>('/patients/me/consents'),
  });
  const locationConsented = !!consents.data?.some((c) => c.purpose === 'LOCATION_FOR_SEARCH');

  const [origin, setOrigin] = useState<Origin | null>(initial ? { lat: initial.lat, lon: initial.lon, place: initial.place, district: initial.district } : null);
  const [geo, setGeo] = useState<GeoState>('idle');
  const [geoError, setGeoError] = useState<string | null>(null);
  const [originError, setOriginError] = useState<string | null>(null);
  const locationRef = useRef<HTMLDivElement>(null);

  const { register, handleSubmit, watch, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { need: initial?.need ?? '', symptoms: initial?.q ?? '', radius: String(initial?.radius ?? DEFAULT_RADIUS) },
  });
  const symptoms = watch('symptoms');
  const needCode = watch('need');

  // SAFETY: evaluated synchronously on every keystroke, before (and independent of) any search request.
  const flags = useMemo(() => detectRedFlags(symptoms, ruleset.data), [symptoms, ruleset.data]);
  const selectedNeed = ruleset.data?.needs.find((n) => n.code === needCode);
  const inferredNeed = !needCode && flags[0] ? ruleset.data?.needs.find((n) => n.code === flags[0].need) : undefined;
  const showEmergency = flags.length > 0 || selectedNeed?.urgency === 'EMERGENCY';

  const districts = (catalogue.data?.districts ?? []).filter((d) => DISTRICT_CENTROIDS[d.code]);

  const locate = () => {
    if (!('geolocation' in navigator)) {
      setGeo('error');
      setGeoError('This browser cannot share location. Please choose your district instead.');
      return;
    }
    setGeo('locating');
    setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude: lat, longitude: lon } = pos.coords;
        if (lat < 6 || lat > 37.6 || lon < 68 || lon > 97.5) {
          setGeo('error');
          setGeoError('Your location appears to be outside India. Prana AI covers hospitals in Jammu & Kashmir — please choose a district.');
          return;
        }
        setOrigin({ lat, lon, place: 'Your current location' });
        setOriginError(null);
        setGeo('idle');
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
    setOrigin({ ...c, place: `${d.name} district`, district: code });
    setOriginError(null);
  };

  const onSubmit = (v: FormValues) => {
    if (!origin) {
      setOriginError('Choose where you are so we can find hospitals near you.');
      locationRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const search = toParams({
      ...origin, need: v.need || undefined, q: v.symptoms.trim() || undefined, radius: Number(v.radius) || DEFAULT_RADIUS,
    });
    navigate(`/care/results?${search.toString()}`);
  };

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader eyebrow="Find care" title="Find a suitable hospital near you"
        description="Tell us where you are and what you need. We show verified hospitals with their reported availability and explain every suggestion. Prana AI does not diagnose." />

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
        {/* 1. Location */}
        <Card className="p-5">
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
                    <p className="mt-1 text-[var(--text-muted)]">Your browser will ask for permission. Your location is sent only with this search to rank nearby hospitals. It is not saved to your profile or shared with hospitals.</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button type="button" onClick={locate} icon={<Crosshair className="size-4" aria-hidden />}>Allow and use my location</Button>
                      <Button type="button" variant="ghost" onClick={() => setGeo('idle')}>Not now</Button>
                    </div>
                  </div>
                ) : (
                  <Button type="button" variant="secondary" className="w-full sm:w-auto" loading={geo === 'locating'}
                    icon={<Crosshair className="size-4" aria-hidden />}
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
                        <optgroup label="Other">
                          {districts.filter((d) => d.division !== 'Jammu' && d.division !== 'Kashmir').map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
                        </optgroup>
                      )}
                    </Select>
                  )}
                </Field>
              </>
            )}

            <Field label="Search within" htmlFor="radius">
              <Select id="radius" {...register('radius')}>
                {RADIUS_OPTIONS.map((r) => <option key={r} value={r}>{r} km</option>)}
              </Select>
            </Field>
          </div>
        </Card>

        {/* 2. Symptoms first: the red-flag check must be visible while typing */}
        <Card className="p-5">
          <div className="space-y-4">
            <Field label="Describe what is happening (optional)" htmlFor="symptoms" error={errors.symptoms?.message}
              hint="For example: “high fever for two days” or “fell from a ladder, arm hurts”. English, Hindi or Hinglish.">
              <Textarea id="symptoms" rows={3} maxLength={1000} {...register('symptoms')} aria-describedby="symptom-check" />
            </Field>
            <div id="symptom-check" aria-live="assertive">
              {showEmergency && (
                <EmergencyBanner
                  title={flags.length ? 'This may be an emergency' : 'If this is happening now, treat it as an emergency'}
                  messages={flags.length ? flags.map((f) => f.message) : [`You selected: ${selectedNeed?.label}.`]}
                  mentalHealth={flags.some((f) => f.code === 'SUICIDE_RISK')} />
              )}
            </div>
            {inferredNeed && (
              <p className="text-sm text-[var(--text-muted)]" aria-live="polite">Based on your description we will look for hospitals that handle <strong className="text-[var(--text-main)]">{inferredNeed.label.toLowerCase()}</strong>.</p>
            )}
            {ruleset.isError && (
              <Alert tone="warning" title="Using a basic emergency check">We could not load the full symptom rules. If you are unsure whether it is an emergency, call 112 or 108.</Alert>
            )}
          </div>
        </Card>

        {/* 3. Need */}
        <Card className="p-5">
          <fieldset className="space-y-4">
            <legend className="text-base font-semibold text-[var(--text-main)]">What kind of care do you need?</legend>
            {ruleset.isPending ? <Spinner label="Loading care options" />
              : ruleset.isError ? <ErrorState error={ruleset.error} onRetry={() => ruleset.refetch()} />
                : (
                  <>
                    <NeedOption value="" label="Not sure — use my description" register={register} checked={needCode === ''} />
                    {GROUPS.map((g) => {
                      const items = (ruleset.data as Ruleset).needs.filter((n) => n.urgency === g.urgency);
                      if (!items.length) return null;
                      return (
                        <div key={g.urgency}>
                          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-faint)]">{g.title}</p>
                          <p className="mb-2 text-xs text-[var(--text-faint)]">{g.hint}</p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {items.map((n) => <NeedOption key={n.code} value={n.code} label={n.label} register={register} checked={needCode === n.code} emergency={g.urgency === 'EMERGENCY'} />)}
                          </div>
                        </div>
                      );
                    })}
                  </>
                )}
          </fieldset>
        </Card>

        <div className="sticky bottom-16 z-10 -mx-4 border-t border-[var(--border)] bg-[color-mix(in_srgb,var(--bg-page)_92%,transparent)] px-4 py-3 backdrop-blur md:static md:mx-0 md:border-0 md:bg-transparent md:p-0">
          <Button type="submit" size="lg" className="w-full" icon={<Search className="size-5" aria-hidden />}>Find hospitals</Button>
          <p className="mt-2 text-center text-xs text-[var(--text-faint)]">Results use hospital-reported data that may be out of date. Nothing is booked.</p>
        </div>
      </form>
    </div>
  );
}

function NeedOption({ value, label, register, checked, emergency }: {
  value: string; label: string; checked: boolean; emergency?: boolean;
  register: UseFormRegister<FormValues>;
}) {
  return (
    <label className={`flex cursor-pointer items-center gap-3 rounded-[var(--radius-sm)] border px-3 py-2.5 text-sm transition-colors ${checked
      ? 'border-[var(--primary)] bg-[var(--primary-light)] text-[var(--primary-ink)]'
      : 'border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-main)] hover:border-[var(--border-hover)]'}`}>
      <input type="radio" value={value} className="size-4 accent-[var(--primary)]" {...register('need')} />
      <span className="flex-1">{label}</span>
      {emergency && <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--critical-ink)]">Emergency</span>}
    </label>
  );
}
