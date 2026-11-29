/** The discovery query as carried in the URL between /care and /care/results. */
export interface CareSearch {
  lat: number;
  lon: number;
  place: string;          // human label: "Your current location" or a district name
  district?: string;      // district code when chosen manually
  need?: string;          // ruleset need code
  q?: string;             // free-text symptoms
  radius: number;         // km
}

export const RADIUS_OPTIONS = [25, 50, 75, 150, 300] as const;
export const DEFAULT_RADIUS = 75;

export function toParams(s: CareSearch): URLSearchParams {
  const p = new URLSearchParams();
  p.set('lat', s.lat.toFixed(5));
  p.set('lon', s.lon.toFixed(5));
  p.set('place', s.place);
  if (s.district) p.set('district', s.district);
  if (s.need) p.set('need', s.need);
  if (s.q) p.set('q', s.q);
  p.set('radius', String(s.radius));
  return p;
}

export function fromParams(p: URLSearchParams): CareSearch | null {
  const lat = Number(p.get('lat'));
  const lon = Number(p.get('lon'));
  if (!p.get('lat') || !p.get('lon') || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < 6 || lat > 37.6 || lon < 68 || lon > 97.5) return null;
  const radius = Number(p.get('radius'));
  return {
    lat, lon,
    place: p.get('place') || 'Selected location',
    district: p.get('district') || undefined,
    need: p.get('need') || undefined,
    q: (p.get('q') || '').slice(0, 1000) || undefined,
    radius: Number.isFinite(radius) && radius >= 1 && radius <= 300 ? radius : DEFAULT_RADIUS,
  };
}

export function nextRadius(r: number): number | null {
  const n = RADIUS_OPTIONS.find((x) => x > r);
  return n ?? null;
}
