import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Info, SearchX, SlidersHorizontal } from 'lucide-react';
import { get, post } from '@/lib/api';
import { useCatalogue, useDocumentTitle } from '@/lib/hooks';
import { humanize } from '@/lib/format';
import type { Assessment, DiscoverResponse } from '@/lib/types';
import { Alert, Button, Card, EmptyState, ErrorState, PageHeader, Spinner } from '@/components/ui';
import { btn } from '@/features/public/_parts/content';
import { EmergencyBanner } from './_parts/EmergencyBanner';
import { EmergencyCallPanel } from './_parts/EmergencyCallPanel';
import { detectRedFlags, useRuleset } from './_parts/ruleset';
import { fromParams, nextRadius } from './_parts/search';
import { ResultCard } from './_parts/ResultCard';
import { ResultsMap, type MapTarget } from './_parts/ResultsMap';
import { AssessmentCard } from './_parts/AssessmentCard';
import { DirectoryList } from './_parts/DirectoryList';

const REVIEW_STATUS: Record<string, string> = {
  PENDING_CLINICAL_REVIEW: 'The emergency and matching rules are pending review by a clinical advisor. They are deliberately cautious and may suggest emergency care more often than needed.',
  CLINICALLY_REVIEWED: 'The emergency and matching rules have been reviewed by a clinical advisor.',
};

export default function Results() {
  const [params, setParams] = useSearchParams();
  const emergencyMode = params.get('mode') === 'emergency';
  useDocumentTitle(emergencyMode ? 'Nearest emergency care' : 'Suggested hospitals');
  const navigate = useNavigate();
  const search = useMemo(() => fromParams(params), [params]);
  const ruleset = useRuleset();
  const catalogue = useCatalogue();
  const [selected, setSelected] = useState<MapTarget | null>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const assessmentId = params.get('assessment');
  const assessment = useQuery({
    queryKey: ['assessment', assessmentId], enabled: !!assessmentId, staleTime: Infinity,
    queryFn: () => get<Assessment>(`/triage/assessments/${assessmentId}`),
  });

  // Instant client-side check: shown before the server responds, and kept even if the server disagrees.
  const clientFlags = useMemo(() => detectRedFlags(search?.q ?? '', ruleset.data), [search?.q, ruleset.data]);

  const q = useQuery({
    queryKey: ['discover', search],
    enabled: !!search,
    staleTime: 30_000,
    queryFn: () => post<DiscoverResponse>('/discover', {
      location: { lat: search!.lat, lon: search!.lon },
      need_code: search!.need || null,
      symptoms_text: search!.q || null,
      radius_km: search!.radius,
      limit: 20,
    }, { auth: false, timeoutMs: 30_000 }),
  });

  if (!search) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader eyebrow="Find care" title="Suggested hospitals" />
        <Card>
          <EmptyState icon={<SearchX className="size-8" aria-hidden />} title="Start a search first"
            action={<Link to="/care" className={btn('primary')}>Find care</Link>}>
            Tell us where you are and what you need, and we will suggest suitable hospitals.
          </EmptyState>
        </Card>
      </div>
    );
  }

  const data = q.data;
  const emergency = data?.emergency;
  const flagCodes = new Set([...(emergency?.red_flags ?? []), ...clientFlags.map((f) => f.code)]);
  const isEmergency = emergencyMode || !!emergency || clientFlags.length > 0 || assessment.data?.decision.urgency === 'EMERGENCY';
  const messages = emergency?.messages ?? clientFlags.map((f) => f.message);
  const name = (code: string) => catalogue.data?.service_types.find((s) => s.code === code)?.name
    ?? catalogue.data?.resource_types.find((r) => r.code === code)?.name ?? humanize(code);
  const widen = nextRadius(search.radius);
  const setRadius = (r: number) => { const p = new URLSearchParams(params); p.set('radius', String(r)); setParams(p); };
  const needForRequest = data?.interpreted_need?.code ?? search.need;
  const requestHref = (id: string) => {
    const p = new URLSearchParams({ request: '1', lat: search.lat.toFixed(5), lon: search.lon.toFixed(5) });
    if (needForRequest) p.set('need', needForRequest);
    if (assessmentId) p.set('assessment', assessmentId);
    if (isEmergency) p.set('urgency', 'EMERGENCY');
    return `/care/hospitals/${id}?${p.toString()}`;
  };
  const showRoute = (t: MapTarget) => { setSelected(t); mapRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  const directory = data?.directory ?? [];
  // In an emergency the nearest emergency department matters most: if an unconnected hospital is much closer by road
  // than every connected one, say so first.
  const nearestListed = directory[0];
  const nearestConnected = data?.results.reduce<number | null>((m, r) => (m === null ? r.estimated_travel_minutes
    : Math.min(m, r.estimated_travel_minutes)), null) ?? null;
  const listedMuchCloser = !!nearestListed && (nearestConnected === null
    || nearestListed.estimated_travel_minutes + 15 < nearestConnected);
  const directoryFirst = isEmergency && listedMuchCloser;
  const directoryList = (
    <DirectoryList items={directory} origin={search} title={directoryFirst ? 'Nearest hospitals by road' : undefined}
      onShowRoute={(d) => showRoute({ id: d.id, name: d.name, lat: d.location.lat, lon: d.location.lon })} />
  );

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {isEmergency && (emergency || clientFlags.length > 0)
        ? <EmergencyBanner title={emergency?.title} messages={messages} advice={emergency?.advice} mentalHealth={flagCodes.has('SUICIDE_RISK')} />
        : isEmergency && <EmergencyCallPanel compact />}

      <PageHeader eyebrow={emergencyMode ? 'Emergency' : 'Suggested hospitals'}
        title={emergencyMode ? 'Nearest emergency care' : data?.interpreted_need ? data.interpreted_need.label : 'Hospitals near you'}
        description={<>Near <strong className="text-[var(--text-main)]">{search.place}</strong>{search.district ? ' (approximate)' : ''} · within {search.radius} km{search.q ? <> · “{search.q.length > 80 ? `${search.q.slice(0, 80)}…` : search.q}”</> : null}</>}
        actions={<Link to={`/care?${params.toString()}`} className={btn('secondary', 'sm')}><SlidersHorizontal className="size-4" aria-hidden />Change</Link>} />

      {assessmentId && (
        <details open={!emergencyMode} className="group">
          <summary className="cursor-pointer list-none text-sm font-semibold text-[var(--text-main)]">What we understood <span className="font-normal text-[var(--text-faint)]">(tap to show or hide)</span></summary>
          <div className="mt-2">
            {assessment.isPending ? <Spinner label="Loading your symptom summary" />
              : assessment.isError ? <ErrorState error={assessment.error} onRetry={() => assessment.refetch()} />
                : <AssessmentCard a={assessment.data} />}
          </div>
        </details>
      )}

      <div aria-live="polite" className="sr-only">
        {q.isPending ? 'Searching for hospitals' : data ? `${data.results.length} hospitals on Prana AI and ${directory.length} other hospitals found` : ''}
      </div>

      {q.isPending ? <Card><Spinner label="Finding hospitals and road routes" /></Card>
        : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
          : data && (
            <>
              <div ref={mapRef} className="scroll-mt-20">
                <ResultsMap origin={search} results={data.results} directory={directory} selected={selected}
                  onSelect={setSelected} onOpen={(id) => navigate(requestHref(id).replace('request=1&', ''))} />
              </div>

              {(data.requirements.services.length > 0 || data.requirements.resources.length > 0) && data.results.length > 0 && (
                <p className="text-sm text-[var(--text-muted)]">
                  Hospitals on Prana AI that report{' '}
                  {[...data.requirements.services, ...data.requirements.resources].map(name).join(', ').toLowerCase()}.
                  {data.excluded_count > 0 && ` ${data.excluded_count} nearby ${data.excluded_count === 1 ? 'hospital was' : 'hospitals were'} left out because ${data.excluded_count === 1 ? 'it does' : 'they do'} not report all of these.`}
                </p>
              )}

              {directoryFirst && nearestListed && (
                <Alert tone="danger" title={`Nearest hospital by road: ${nearestListed.name} (about ${nearestListed.estimated_travel_minutes} min)`}>
                  It is not connected to Prana AI, so we cannot show its beds or alert it from here.
                  {nearestConnected !== null ? ` The nearest connected hospital is about ${nearestConnected} min away.` : ''}
                  {' '}In an emergency, call 108, or go to the nearest emergency department and call ahead if you can.
                </Alert>
              )}
              {directoryFirst && directoryList}

              {data.results.length === 0 ? (
                <Card>
                  <EmptyState icon={<SearchX className="size-8" aria-hidden />} title={`No connected hospital found within ${data.radius_km} km`}
                    action={(
                      <div className="flex flex-wrap justify-center gap-2">
                        {widen && <Button onClick={() => setRadius(widen)}>Search within {widen} km</Button>}
                        <Link to={`/care?${params.toString()}`} className={btn('secondary')}>Change search</Link>
                      </div>
                    )}>
                    {directory.length > 0 ? 'Other hospitals near you are listed below — call them before you go. ' : ''}
                    In an emergency, call 112 or 108.
                  </EmptyState>
                </Card>
              ) : (
                <div className="space-y-4">
                  <p className="text-sm font-medium text-[var(--text-main)]">{data.results.length} {data.results.length === 1 ? 'hospital' : 'hospitals'} on Prana AI with reported availability</p>
                  {data.results.map((r, i) => (
                    <ResultCard key={r.hospital.id} r={r} rank={i + 1} requestHref={requestHref(r.hospital.id)} emergency={isEmergency}
                      onShowRoute={() => showRoute({ id: r.hospital.id, name: r.hospital.name, lat: r.hospital.location.lat, lon: r.hospital.location.lon })} />
                  ))}
                </div>
              )}

              {!directoryFirst && directoryList}

              {widen && data.results.length > 0 && (
                <p className="text-center text-sm text-[var(--text-muted)]">
                  Not what you need? <button type="button" className="font-medium text-[var(--primary)] hover:underline" onClick={() => setRadius(widen)}>Search within {widen} km</button>
                </p>
              )}

              <Alert tone="info" title="Please read">
                <p>{data.disclaimer}</p>
                <p className="mt-1.5 flex items-start gap-1.5 text-xs">
                  <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span>{data.routing.note} Method: {data.method.type.replace(/-/g, ' ')}, ruleset {data.method.ruleset}. {REVIEW_STATUS[data.method.clinical_review_status] ?? `Clinical review status: ${humanize(data.method.clinical_review_status)}.`}</span>
                </p>
              </Alert>
            </>
          )}
    </div>
  );
}
