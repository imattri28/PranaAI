import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { Ambulance, Crosshair, HeartHandshake, MapPin, Phone, ShieldAlert } from 'lucide-react';
import { post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCatalogue, useDocumentTitle } from '@/lib/hooks';
import type { DiscoverResponse } from '@/lib/types';
import { Alert, Button, Card, EmptyState, ErrorState, Field, Select, Spinner } from '@/components/ui';
import { EmergencyBanner } from '@/features/care/_parts/EmergencyBanner';
import { detectRedFlags, useRuleset } from '@/features/care/_parts/ruleset';
import { DISTRICT_CENTROIDS } from '@/features/care/_parts/districts';
import { ResultCard } from '@/features/care/_parts/ResultCard';
import { SymptomInput } from '@/features/care/_parts/SymptomInput';
import type { SpeechLanguage } from '@/features/care/_parts/speech';

const CALLS = [
  { n: '112', label: 'Emergency', hint: 'Police, fire, ambulance', Icon: Phone },
  { n: '108', label: 'Ambulance', hint: 'Free emergency ambulance', Icon: Ambulance },
  { n: '14416', label: 'Tele-MANAS', hint: 'Mental health crisis', Icon: HeartHandshake },
];

/**
 * Public emergency page. Nothing here waits for sign-in or for any server: the call buttons and the red-flag
 * check work immediately. Hospital suggestions use hospital-reported data and are never a dispatch or a booking.
 */
export default function Emergency() {
  useDocumentTitle('Emergency');
  const { user, hasRole } = useAuth();
  const ruleset = useRuleset();
  const catalogue = useCatalogue();
  const [text, setText] = useState('');
  const [language, setLanguage] = useState<SpeechLanguage>('en-IN');
  const [geoError, setGeoError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const flags = useMemo(() => detectRedFlags(text, ruleset.data), [text, ruleset.data]);
  const need = flags[0]?.need ?? 'EMERGENCY_CARE';

  const search = useMutation({
    mutationFn: (o: { lat: number; lon: number }) => post<DiscoverResponse>('/discover', {
      location: o, need_code: need, symptoms_text: text.trim() || null, radius_km: 150, limit: 5,
    }, { auth: false }),
  });

  const locate = () => {
    if (!('geolocation' in navigator)) { setGeoError('This browser cannot share location. Choose your district below.'); return; }
    setLocating(true); setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      (p) => { setLocating(false); search.mutate({ lat: p.coords.latitude, lon: p.coords.longitude }); },
      () => { setLocating(false); setGeoError('We could not get your location. Choose your district below.'); },
      { timeout: 10_000, maximumAge: 5 * 60_000 },
    );
  };
  const districts = (catalogue.data?.districts ?? []).filter((d) => DISTRICT_CENTROIDS[d.code]);
  const isPatient = !!user && hasRole('PATIENT');
  const requestHref = (id: string) => `/care/hospitals/${id}?request=1&need=${encodeURIComponent(need)}&urgency=EMERGENCY`;

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:py-8">
      <div>
        <p className="text-sm font-semibold uppercase tracking-wide text-[var(--critical-ink)]">Emergency</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-[var(--text-main)] sm:text-3xl">If someone may be in danger, call now</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">Do not wait for this website or for a hospital to reply. Calling is always faster.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {CALLS.map(({ n, label, hint, Icon }) => (
          <a key={n} href={`tel:${n}`} className="flex items-center gap-3 rounded-[var(--radius-md)] bg-[var(--critical)] p-4 text-white shadow-[var(--shadow-md)] hover:bg-[var(--critical-dark)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--critical)]">
            <Icon className="size-7 shrink-0" aria-hidden />
            <span><span className="block text-2xl font-bold leading-none">{n}</span><span className="block text-sm font-semibold">{label}</span><span className="block text-xs opacity-90">{hint}</span></span>
          </a>
        ))}
      </div>

      <Card className="p-5">
        <div className="space-y-3">
          <h2 className="flex items-center gap-2 text-base font-semibold"><ShieldAlert className="size-4 text-[var(--critical)]" aria-hidden />Check for warning signs (optional)</h2>
          <p className="text-sm text-[var(--text-muted)]">Type or say what is happening. The check runs on this device as you type — nothing is sent until you search for hospitals.</p>
          <SymptomInput id="em-symptoms" value={text} onChange={setText} language={language} onLanguage={setLanguage} onSpoke={() => undefined} describedBy="em-check" />
          <div id="em-check" aria-live="assertive">
            {flags.length > 0 && <EmergencyBanner messages={flags.map((f) => f.message)} mentalHealth={flags.some((f) => f.code === 'SUICIDE_RISK')} />}
            {text.trim().length > 3 && flags.length === 0 && ruleset.data && (
              <Alert tone="info">No emergency warning signs were found in your words — but if you think it is an emergency, it is. Call 112 or 108.</Alert>
            )}
          </div>
        </div>
      </Card>

      <Card className="p-5">
        <div className="space-y-4">
          <h2 className="flex items-center gap-2 text-base font-semibold"><MapPin className="size-4 text-[var(--primary)]" aria-hidden />Nearest emergency departments</h2>
          <p className="text-sm text-[var(--text-muted)]">Verified hospitals that report an emergency department, ranked by capability, reported availability and travel time. Your location is used only for this search.</p>
          <div className="flex flex-wrap items-end gap-3">
            <Button type="button" onClick={locate} loading={locating || search.isPending} icon={<Crosshair className="size-4" aria-hidden />}>Use my location</Button>
            <Field label="or choose your district" htmlFor="em-district">
              <Select id="em-district" defaultValue="" disabled={catalogue.isPending} onChange={(e) => {
                const c = DISTRICT_CENTROIDS[e.target.value]; if (c) search.mutate({ lat: c.lat, lon: c.lon });
              }}>
                <option value="">{catalogue.isPending ? 'Loading…' : 'Select a district'}</option>
                {districts.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
              </Select>
            </Field>
          </div>
          {geoError && <Alert tone="warning">{geoError}</Alert>}
          {search.isPending && <Spinner label="Finding emergency departments" />}
          {search.isError && <ErrorState error={search.error} onRetry={() => search.variables && search.mutate(search.variables)} />}
          {search.data && (search.data.results.length === 0 ? (
            <EmptyState title="No emergency departments found nearby">No verified hospital within 150 km reports what is needed. Call 108 — the ambulance service knows the nearest facility.</EmptyState>
          ) : (
            <div className="space-y-3">
              {search.data.results.map((r, i) => <ResultCard key={r.hospital.id} r={r} rank={i + 1} requestHref={requestHref(r.hospital.id)} />)}
              <Alert tone="warning" title="Before you travel">
                Call the hospital’s emergency number if you can. Availability is reported by the hospital and may have changed; it is not a booking and no ambulance has been sent.
                {!isPatient && <> To ask a hospital to confirm it can receive you, or to hold a bed, <Link to="/care/login" state={{ from: '/care' }} className="font-medium underline">sign in with your mobile number</Link> — it takes a minute.</>}
              </Alert>
            </div>
          ))}
        </div>
      </Card>

      <p className="text-center text-xs text-[var(--text-faint)]">Prana AI does not diagnose and does not dispatch ambulances. In any doubt, call 112 or 108.</p>
    </div>
  );
}
