import { Link } from 'react-router-dom';
import { CheckCircle2, ChevronRight, Clock, HelpCircle, MapPin, Navigation, PhoneCall, Phone, Stethoscope } from 'lucide-react';
import type { MatchResult } from '@/lib/types';
import { Badge, Card, DemoBadge, Freshness, StatusChip } from '@/components/ui';
import { btn } from '@/features/public/_parts/content';
import { displayPhone, typeLabel } from '@/features/public/_parts/labels';
import { formatMinutes } from '@/components/map/basemap';

const FACTOR_LABEL: Record<string, string> = {
  capability: 'Offers the services you need',
  availability: 'Reported availability of required beds / equipment',
  travel: 'Estimated travel time',
  specialist: 'Specialist on duty',
  other: 'Open 24×7 and has an emergency line',
};

export function SpecialistStatus({ status }: { status: string }) {
  switch (status) {
    case 'CONFIRMED':
      return <Badge tone="success" icon={<CheckCircle2 className="size-3.5" aria-hidden />}>Specialist on duty · confirmed by hospital</Badge>;
    case 'SCHEDULED':
      return <Badge tone="warning" icon={<Clock className="size-3.5" aria-hidden />}>Specialist scheduled · not confirmed</Badge>;
    case 'ON_CALL':
      return <Badge tone="info" icon={<Stethoscope className="size-3.5" aria-hidden />}>Specialist on call</Badge>;
    case 'NONE':
      return <Badge icon={<HelpCircle className="size-3.5" aria-hidden />}>No specialist on duty reported</Badge>;
    default:
      return null;
  }
}

export function ResultCard({ r, rank, requestHref, onShowRoute, emergency }: {
  r: MatchResult; rank: number; requestHref: string; onShowRoute?: () => void; emergency?: boolean;
}) {
  const h = r.hospital;
  const factors = Object.entries(r.factors);
  return (
    <Card as="article" aria-labelledby={`res-${h.id}`} className="overflow-hidden">
      <div className="p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--primary)] text-xs font-semibold text-white" aria-hidden>{rank}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id={`res-${h.id}`} className="text-base font-semibold text-[var(--text-main)]">
                <Link to={`/care/hospitals/${h.id}`} className="hover:text-[var(--primary)] hover:underline">{h.name}</Link>
              </h2>
              <DemoBadge show={h.is_synthetic} />
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-faint)]">{typeLabel(h.hospital_type)} · {h.city}, {h.district.name}{h.is_24x7 ? ' · Open 24×7' : ''}</p>
            <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1"><MapPin className="size-4" aria-hidden />{r.distance_km} km away</span>
              <span className="inline-flex items-center gap-1"><Navigation className="size-4" aria-hidden />about {formatMinutes(r.estimated_travel_minutes)} by road <span className="text-xs text-[var(--text-faint)]">({r.travel_source === 'osrm' ? 'road route' : 'straight-line estimate'}, ~{r.estimated_road_km} km)</span></span>
            </p>
          </div>
        </div>

        {(r.resources.length > 0 || r.specialist_status !== 'NOT_REQUIRED') && (
          <div className="mt-4 space-y-2 rounded-[var(--radius-sm)] bg-[var(--bg-card-subtle)] p-3">
            {r.resources.map((res) => (
              <div key={res.resource_code} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="text-sm font-medium text-[var(--text-main)]">{res.name}</span>
                <span className="flex flex-col items-end gap-0.5">
                  <StatusChip status={res.status} available={res.available} />
                  <Freshness at={res.reported_at} source={res.source} thresholdMinutes={res.freshness_threshold_minutes} />
                </span>
              </div>
            ))}
            {r.specialist_status !== 'NOT_REQUIRED' && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-sm font-medium text-[var(--text-main)]">Specialist</span>
                <SpecialistStatus status={r.specialist_status} />
              </div>
            )}
          </div>
        )}

        {r.explanation.length > 0 && (
          <div className="mt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-faint)]">Why this hospital</h3>
            <ul className="mt-1.5 space-y-1 text-sm text-[var(--text-muted)]">
              {r.explanation.map((line) => (
                <li key={line} className="flex gap-2"><ChevronRight className="mt-0.5 size-4 shrink-0 text-[var(--primary)]" aria-hidden />{line}</li>
              ))}
            </ul>
          </div>
        )}

        <details className="group mt-3 text-sm">
          <summary className="cursor-pointer select-none font-medium text-[var(--primary)] hover:underline">How this ranking was calculated (score {r.score} / 100)</summary>
          <table className="mt-2 w-full text-left text-xs">
            <thead className="text-[var(--text-faint)]">
              <tr><th className="py-1 font-medium">Factor</th><th className="py-1 text-right font-medium">Weight</th><th className="py-1 text-right font-medium">Met</th><th className="py-1 text-right font-medium">Points</th></tr>
            </thead>
            <tbody className="text-[var(--text-muted)]">
              {factors.map(([k, f]) => (
                <tr key={k} className="border-t border-[var(--border)]">
                  <td className="py-1.5 pr-2">{FACTOR_LABEL[k] ?? k}</td>
                  <td className="py-1.5 text-right tabular-nums">{f.weight}</td>
                  <td className="py-1.5 text-right tabular-nums">{Math.round(f.value * 100)}%</td>
                  <td className="py-1.5 text-right tabular-nums">{f.points}</td>
                </tr>
              ))}
              <tr className="border-t border-[var(--border)] font-semibold text-[var(--text-main)]">
                <td className="py-1.5" colSpan={3}>Total</td><td className="py-1.5 text-right tabular-nums">{r.score}</td>
              </tr>
            </tbody>
          </table>
          <p className="mt-2 text-xs text-[var(--text-faint)]">Weights are provisional and awaiting clinical and operational review. No hospital pays for placement.</p>
        </details>
      </div>

      <div className="flex flex-wrap gap-2 border-t border-[var(--border)] bg-[var(--bg-card-subtle)] px-4 py-3 sm:px-5">
        {h.emergency_phone && (
          <a href={`tel:${h.emergency_phone}`} className={btn('emergency', 'sm')} aria-label={`Call ${h.name} emergency line ${displayPhone(h.emergency_phone)}`}>
            <PhoneCall className="size-4" aria-hidden />Emergency line
          </a>
        )}
        {h.phone && (
          <a href={`tel:${h.phone}`} className={btn('secondary', 'sm')} aria-label={`Call ${h.name} on ${displayPhone(h.phone)}`}>
            <Phone className="size-4" aria-hidden />Call
          </a>
        )}
        {onShowRoute && (
          <button type="button" onClick={onShowRoute} className={btn('secondary', 'sm')}><Navigation className="size-4" aria-hidden />Route</button>
        )}
        <Link to={requestHref} className={btn('primary', 'sm', 'ml-auto')}>{emergency ? 'Alert hospital & ask for a bed' : 'Request confirmation'}</Link>
      </div>
    </Card>
  );
}
