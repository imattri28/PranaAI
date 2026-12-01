import { useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BedDouble, CheckCircle2, CircleSlash, Clock3, Cpu, Globe, Mail, MapPin, MinusCircle, Phone, PhoneCall, Stethoscope, UserRound } from 'lucide-react';
import { get } from '@/lib/api';
import { useCatalogue } from '@/lib/hooks';
import { humanize, time, timeAgo } from '@/lib/format';
import type { DoctorRow, Hospital, HospitalService, ResourceState } from '@/lib/types';
import { Badge, Card, CardHeader, DemoBadge, EmptyState, ErrorState, Freshness, Spinner, StatusChip } from '@/components/ui';
import { btn } from './content';
import { displayPhone, ownershipLabel, typeLabel } from './labels';

export type PublicResource = Pick<ResourceState, 'resource_code' | 'name' | 'category' | 'total_capacity'
  | 'operational_capacity' | 'available' | 'status' | 'reported_at' | 'source' | 'age_minutes' | 'freshness_threshold_minutes'>;

export interface PublicAvailability { hospital_id: string; disclaimer: string; items: PublicResource[] }
export interface Roster { items: DoctorRow[]; note: string }

// ---------------------------------------------------------------- data hooks
export function useHospital(id: string | undefined) {
  return useQuery({ queryKey: ['hospital', id], enabled: !!id, queryFn: () => get<Hospital>(`/hospitals/${id}`) });
}

export function useAvailability(id: string | undefined) {
  return useQuery({
    queryKey: ['availability', id], enabled: !!id, refetchInterval: 60_000,
    queryFn: () => get<PublicAvailability>(`/hospitals/${id}/availability`),
  });
}

export function useRoster(id: string | undefined) {
  return useQuery({
    queryKey: ['roster', id], enabled: !!id, refetchInterval: 120_000,
    queryFn: () => get<Roster>(`/hospitals/${id}/doctors`),
  });
}

// ---------------------------------------------------------------- header & contact
export function ContactButtons({ hospital, size = 'md' }: { hospital: Pick<Hospital, 'phone' | 'emergency_phone' | 'name'>; size?: 'sm' | 'md' }) {
  if (!hospital.phone && !hospital.emergency_phone) {
    return <p className="text-sm text-[var(--text-faint)]">No phone number published. In an emergency call 112 or 108.</p>;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {hospital.emergency_phone && (
        <a href={`tel:${hospital.emergency_phone}`} className={btn('emergency', size)} aria-label={`Call ${hospital.name} emergency line ${displayPhone(hospital.emergency_phone)}`}>
          <PhoneCall className="size-4" aria-hidden />Emergency line
        </a>
      )}
      {hospital.phone && (
        <a href={`tel:${hospital.phone}`} className={btn('secondary', size)} aria-label={`Call ${hospital.name} on ${displayPhone(hospital.phone)}`}>
          <Phone className="size-4" aria-hidden />Call {displayPhone(hospital.phone)}
        </a>
      )}
    </div>
  );
}

export function HospitalHeader({ hospital, actions }: { hospital: Hospital; actions?: ReactNode }) {
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="primary">{typeLabel(hospital.hospital_type)}</Badge>
        <Badge>{ownershipLabel(hospital.ownership)}</Badge>
        {hospital.is_24x7 && <Badge tone="info" icon={<Clock3 className="size-3.5" aria-hidden />}>Open 24×7</Badge>}
        {hospital.verification_status === 'VERIFIED' && <Badge tone="success" icon={<CheckCircle2 className="size-3.5" aria-hidden />}>Verified facility</Badge>}
        <DemoBadge show={hospital.is_synthetic} />
      </div>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight text-[var(--text-main)]">{hospital.name}</h1>
      <p className="mt-1.5 flex items-start gap-1.5 text-sm text-[var(--text-muted)]">
        <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{[hospital.address_line, hospital.city, hospital.pincode].filter(Boolean).join(', ')} · {hospital.district.name} district</span>
      </p>
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {hospital.email && <a className="inline-flex items-center gap-1.5 text-[var(--primary)] hover:underline" href={`mailto:${hospital.email}`}><Mail className="size-4" aria-hidden />{hospital.email}</a>}
        {hospital.website && <a className="inline-flex items-center gap-1.5 text-[var(--primary)] hover:underline" href={hospital.website} target="_blank" rel="noopener noreferrer"><Globe className="size-4" aria-hidden />Website</a>}
        <a className="inline-flex items-center gap-1.5 text-[var(--primary)] hover:underline" target="_blank" rel="noopener noreferrer"
          href={`https://www.openstreetmap.org/?mlat=${hospital.location.lat}&mlon=${hospital.location.lon}#map=15/${hospital.location.lat}/${hospital.location.lon}`}>
          <MapPin className="size-4" aria-hidden />Open in map
        </a>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <ContactButtons hospital={hospital} />
        {actions}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- availability
export function ResourceRow({ r }: { r: PublicResource }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-[var(--text-main)]">{r.name}</p>
        {r.operational_capacity !== null && r.operational_capacity !== undefined
          ? <p className="text-xs text-[var(--text-faint)]">{r.operational_capacity} in service{r.total_capacity !== r.operational_capacity ? ` of ${r.total_capacity}` : ''}</p>
          : <p className="text-xs text-[var(--text-faint)]">The hospital publishes status only, not numbers</p>}
      </div>
      <div className="flex flex-col items-end gap-1">
        <StatusChip status={r.status} available={r.available} />
        <Freshness at={r.reported_at} source={r.source} thresholdMinutes={r.freshness_threshold_minutes} />
      </div>
    </li>
  );
}

export function AvailabilitySection({ hospitalId }: { hospitalId: string }) {
  const q = useAvailability(hospitalId);
  const groups = useMemo(() => {
    const items = q.data?.items ?? [];
    return [
      { key: 'BED', title: 'Beds', Icon: BedDouble, items: items.filter((i) => i.category === 'BED') },
      { key: 'EQUIPMENT', title: 'Equipment', Icon: Cpu, items: items.filter((i) => i.category !== 'BED') },
    ].filter((g) => g.items.length > 0);
  }, [q.data]);
  return (
    <Card>
      <CardHeader title="Reported availability"
        subtitle="Figures are reported by the hospital and may be out of date. Availability is not a booking." />
      <div className="px-5 pb-4" aria-live="polite">
        {q.isPending ? <Spinner label="Loading availability" />
          : q.isError ? <div className="pt-4"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>
            : groups.length === 0 ? <EmptyState title="No availability reported">This hospital has not published bed or equipment figures yet. Call the hospital to ask.</EmptyState>
              : groups.map((g) => (
                <div key={g.key} className="pt-3">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--text-faint)]"><g.Icon className="size-3.5" aria-hidden />{g.title}</h3>
                  <ul className="divide-y divide-[var(--border)]">{g.items.map((r) => <ResourceRow key={r.resource_code} r={r} />)}</ul>
                </div>
              ))}
        {q.data?.disclaimer && <p className="mt-3 text-xs text-[var(--text-faint)]">{q.data.disclaimer}</p>}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- services
const SERVICE_META: Record<HospitalService['status'], { label: string; tone: 'success' | 'warning' | 'neutral'; Icon: typeof CheckCircle2 }> = {
  AVAILABLE: { label: 'Offered', tone: 'success', Icon: CheckCircle2 },
  LIMITED: { label: 'Limited', tone: 'warning', Icon: MinusCircle },
  UNAVAILABLE: { label: 'Not available now', tone: 'neutral', Icon: CircleSlash },
};

export function ServicesSection({ services }: { services: HospitalService[] }) {
  return (
    <Card>
      <CardHeader title="Services" subtitle="Declared by the hospital. Ask the hospital to confirm before travelling." />
      {services.length === 0 ? <EmptyState title="No services declared yet" /> : (
        <ul className="divide-y divide-[var(--border)] px-5">
          {services.map((s) => {
            const m = SERVICE_META[s.status];
            return (
              <li key={s.service_code} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--text-main)]">{s.name}</p>
                  <p className="text-xs text-[var(--text-faint)]">{s.is_24x7 ? '24×7 · ' : ''}Updated {timeAgo(s.reported_at)}{s.notes ? ` · ${s.notes}` : ''}</p>
                </div>
                <Badge tone={m.tone} icon={<m.Icon className="size-3.5" aria-hidden />}>{m.label}</Badge>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- doctors
export function doctorStatus(a: DoctorRow['availability']): { label: string; tone: 'success' | 'warning' | 'info' | 'neutral' } {
  const until = a.until ? ` until ${time(a.until)}` : '';
  switch (a.status) {
    case 'ON_DUTY':
    case 'EMERGENCY_COVER': {
      const what = a.status === 'ON_DUTY' ? 'On duty' : 'Emergency cover';
      return a.confirmed ? { label: `${what}${until} · confirmed by hospital`, tone: 'success' }
        : { label: `${what} scheduled${until} · not confirmed`, tone: 'warning' };
    }
    case 'ON_CALL': return { label: `On call${until}${a.confirmed ? ' · confirmed' : ' · scheduled'}`, tone: 'info' };
    case 'LEAVE': return { label: 'On leave', tone: 'neutral' };
    case 'UNAVAILABLE': return { label: 'Unavailable', tone: 'neutral' };
    default: return { label: 'No duty scheduled now', tone: 'neutral' };
  }
}

export function RosterSection({ hospitalId }: { hospitalId: string }) {
  const q = useRoster(hospitalId);
  const cat = useCatalogue();
  const specName = (code: string) => cat.data?.specialties.find((s) => s.code === code)?.name ?? humanize(code);
  return (
    <Card>
      <CardHeader title="Doctors" subtitle={q.data?.note ?? 'Published duty roster.'} />
      <div aria-live="polite">
        {q.isPending ? <Spinner label="Loading doctors" />
          : q.isError ? <div className="p-5"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>
            : q.data.items.length === 0 ? <EmptyState icon={<Stethoscope className="size-8" aria-hidden />} title="No doctors listed">This hospital has not published its doctor roster.</EmptyState>
              : (
                <ul className="divide-y divide-[var(--border)] px-5">
                  {q.data.items.map((d, i) => {
                    const st = doctorStatus(d.availability);
                    return (
                      <li key={d.id ?? `specialty-${i}`} className="flex flex-wrap items-center justify-between gap-2 py-3">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-[var(--bg-card-subtle)] text-[var(--text-faint)]"><UserRound className="size-4" aria-hidden /></span>
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[var(--text-main)]">{d.full_name ?? specName(d.specialty_code)}</p>
                            <p className="text-xs text-[var(--text-faint)]">{[specName(d.specialty_code), d.designation, d.qualification].filter(Boolean).join(' · ')}</p>
                          </div>
                        </div>
                        <Badge tone={st.tone}>{st.label}</Badge>
                      </li>
                    );
                  })}
                </ul>
              )}
      </div>
    </Card>
  );
}
