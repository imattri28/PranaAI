import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';
import type { AvailabilityStatus } from '@/lib/types';

/** GET /public/overview — the home page's live summary (verified hospitals only, no patient data). */
export interface OverviewHospital {
  id: string;
  name: string;
  hospital_type: string;
  district: string;
  district_code: string;
  lat: number;
  lon: number;
  last_updated: string | null;
  is_synthetic: boolean;
}

export interface OverviewUpdate {
  hospital: { id: string; name: string; district: string };
  resource_code: string;
  name: string;
  category: 'BED' | 'EQUIPMENT' | null;
  /** null when the hospital publishes status only. */
  available: number | null;
  counts_hidden: boolean;
  status: AvailabilityStatus;
  reported_at: string | null;
  source: string | null;
  age_minutes: number | null;
  freshness_threshold_minutes: number;
}

export interface Overview {
  generated_at: string;
  counts: { connected_hospitals: number; districts_covered: number; districts_total: number; osm_listed: number };
  icu_beds: {
    /** null when no hospital has a current, published ICU report ("no data", not "none free"). */
    available: number | null;
    hospitals_reporting: number;
    hospitals_status_only: number;
    hospitals_not_current: number;
    latest_report_at: string | null;
  };
  hospitals: OverviewHospital[];
  /** [lat, lon] of OpenStreetMap listings not yet connected. */
  listings: [number, number][];
  updates: OverviewUpdate[];
  attribution: string;
  disclaimer: string;
}

export const REFRESH_MS = 30_000;
/** A connected hospital pulses on the map when it reported within this window. */
export const RECENT_MINUTES = 5;

export function useOverview() {
  return useQuery({
    queryKey: ['public', 'overview'],
    queryFn: () => get<Overview>('/public/overview'),
    refetchInterval: REFRESH_MS,
    staleTime: 15_000,
  });
}

export function minutesSince(iso: string | null | undefined, now = Date.now()): number | null {
  return iso ? (now - new Date(iso).getTime()) / 60_000 : null;
}

export const fmt = (n: number) => n.toLocaleString('en-IN');
