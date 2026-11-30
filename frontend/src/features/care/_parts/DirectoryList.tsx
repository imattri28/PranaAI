import { Link } from 'react-router-dom';
import { BadgeCheck, ExternalLink, Globe, Navigation, Phone, Siren } from 'lucide-react';
import type { DirectoryFacility, DirectoryVerification } from '@/lib/types';
import { Badge, Card, CardHeader } from '@/components/ui';
import { btn } from '@/features/public/_parts/content';
import { displayPhone } from '@/features/public/_parts/labels';
import { formatMinutes, googleDirectionsUrl } from '@/components/map/basemap';

const TYPE_LABEL: Record<string, string> = {
  MEDICAL_COLLEGE: 'Medical college', SUPER_SPECIALTY: 'Super-speciality', DISTRICT_HOSPITAL: 'District hospital',
  SUB_DISTRICT_HOSPITAL: 'Sub-district hospital', COMMUNITY_HEALTH_CENTRE: 'Community health centre',
  PRIMARY_HEALTH_CENTRE: 'Primary health centre', NURSING_HOME: 'Nursing home', CLINIC: 'Clinic',
  ARMED_FORCES: 'Armed forces hospital', HOSPITAL: 'Hospital',
};

const FIELD_LABEL: Record<string, string> = {
  name: 'name', facility_type: 'type', ownership: 'ownership', address: 'address', phone: 'phone',
  emergency_phone: 'emergency number', website: 'website', location: 'location',
};

function host(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

function checkedOn(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Which details were checked against official sources, with links to those sources. */
function Verified({ v }: { v: DirectoryVerification }) {
  const fields = v.fields.map((f) => FIELD_LABEL[f] ?? f);
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[var(--text-muted)]">
      <BadgeCheck className="size-3.5 text-[var(--stable-ink)]" aria-hidden />
      <span>Checked against official sources on {checkedOn(v.verified_on)}: {fields.join(', ')}.</span>
      {v.sources.slice(0, 3).map((s) => (
        <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-[var(--primary)] hover:underline">
          {host(s.url)}<ExternalLink className="size-3" aria-hidden />
        </a>
      ))}
    </p>
  );
}

/** Real hospitals from OpenStreetMap (some checked against official sources) that are not connected to Prana AI.
 *  Never shows availability. */
export function DirectoryList({ items, origin, onShowRoute, title = 'Other hospitals nearby' }: {
  items: DirectoryFacility[]; origin: { lat: number; lon: number }; onShowRoute: (d: DirectoryFacility) => void; title?: string;
}) {
  if (!items.length) return null;
  const fromOsm = items.some((d) => d.source === 'OpenStreetMap');
  const anyVerified = items.some((d) => (d.verified?.fields.length ?? 0) > 0);
  return (
    <Card>
      <CardHeader title={title}
        subtitle="Real hospitals that are not connected to Prana AI. We have no live beds or doctors for them — call before you go." />
      <ul className="divide-y divide-[var(--border)]">
        {items.map((d) => (
          <li key={d.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
            <div className="min-w-0">
              <p className="font-medium text-[var(--text-main)]">{d.name}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
                <span>{TYPE_LABEL[d.facility_type] ?? 'Hospital'} · {d.district} district</span>
                {d.ownership === 'PUBLIC' && <Badge>Government</Badge>}
                {d.ownership === 'TRUST' && <Badge>Trust-run</Badge>}
                {d.emergency === true && <Badge tone="info">Emergency (as mapped)</Badge>}
                <span className="inline-flex items-center gap-1"><Navigation className="size-3.5" aria-hidden />
                  about {formatMinutes(d.estimated_travel_minutes)} by road ({d.estimated_road_km} km{d.travel_source === 'osrm' ? '' : ', straight-line estimate'})</span>
              </p>
              {d.address && <p className="mt-0.5 text-xs text-[var(--text-faint)]">{d.address}</p>}
              {d.verified && d.verified.fields.length > 0 && <Verified v={d.verified} />}
              <Link to={`/register-hospital?claim=${d.id}`} className="mt-0.5 inline-block text-xs font-medium text-[var(--primary)] hover:underline">
                Work at this hospital? Claim this listing
              </Link>
            </div>
            <div className="flex flex-wrap gap-2">
              {d.phone ? (
                <a href={`tel:${d.phone}`} className={btn('secondary', 'sm')} aria-label={`Call ${d.name} on ${displayPhone(d.phone)}`}>
                  <Phone className="size-4" aria-hidden />Call
                </a>
              ) : <span className="self-center text-xs text-[var(--text-faint)]">No phone listed</span>}
              {d.emergency_phone && (
                <a href={`tel:${d.emergency_phone}`} className={btn('secondary', 'sm')}
                  aria-label={`Call the emergency number of ${d.name} on ${displayPhone(d.emergency_phone)}`}>
                  <Siren className="size-4" aria-hidden />Emergency line
                </a>
              )}
              {d.website && /^https?:\/\//.test(d.website) && (
                <a href={d.website} target="_blank" rel="noopener noreferrer" className={btn('ghost', 'sm')}><Globe className="size-4" aria-hidden />Website</a>
              )}
              <button type="button" onClick={() => onShowRoute(d)} className={btn('secondary', 'sm')}><Navigation className="size-4" aria-hidden />Route</button>
              <a href={googleDirectionsUrl(origin, d.location)} target="_blank" rel="noopener" className={btn('ghost', 'sm')}>
                Directions<ExternalLink className="size-3.5" aria-hidden />
              </a>
            </div>
          </li>
        ))}
      </ul>
      <p className="border-t border-[var(--border)] px-5 py-2 text-[11px] text-[var(--text-faint)]">
        {fromOsm && <>Locations © OpenStreetMap contributors (ODbL). </>}
        {anyVerified
          ? 'Details marked as checked come from official sources on the date shown; everything else is as mapped and may be out of date. '
          : 'Details are as mapped and may be out of date. '}
        Hospital types are read from names unless checked. Hospitals can claim their listing to share live availability.
      </p>
    </Card>
  );
}
