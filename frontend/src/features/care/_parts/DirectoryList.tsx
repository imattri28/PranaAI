import { Link } from 'react-router-dom';
import { ExternalLink, Globe, Navigation, Phone } from 'lucide-react';
import type { DirectoryFacility } from '@/lib/types';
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

/** Real hospitals from OpenStreetMap that are not connected to Prana AI. Never shows availability. */
export function DirectoryList({ items, origin, onShowRoute, title = 'Other hospitals nearby' }: {
  items: DirectoryFacility[]; origin: { lat: number; lon: number }; onShowRoute: (d: DirectoryFacility) => void; title?: string;
}) {
  if (!items.length) return null;
  return (
    <Card>
      <CardHeader title={title}
        subtitle="Real hospitals mapped in OpenStreetMap that are not connected to Prana AI. We have no live beds or doctors for them — call before you go." />
      <ul className="divide-y divide-[var(--border)]">
        {items.map((d) => (
          <li key={d.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
            <div className="min-w-0">
              <p className="font-medium text-[var(--text-main)]">{d.name}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
                <span>{TYPE_LABEL[d.facility_type] ?? 'Hospital'} · {d.district} district</span>
                {d.ownership === 'PUBLIC' && <Badge>Government</Badge>}
                {d.emergency === true && <Badge tone="info">Emergency (as mapped)</Badge>}
                <span className="inline-flex items-center gap-1"><Navigation className="size-3.5" aria-hidden />
                  about {formatMinutes(d.estimated_travel_minutes)} by road ({d.estimated_road_km} km{d.travel_source === 'osrm' ? '' : ', straight-line estimate'})</span>
              </p>
              {d.address && <p className="mt-0.5 text-xs text-[var(--text-faint)]">{d.address}</p>}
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
        Listings {items[0].attribution} (ODbL). Hospital types are read from names and may be wrong. Hospitals can claim their listing to share live availability.
      </p>
    </Card>
  );
}
