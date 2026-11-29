// Shapes returned by backend/prana/analytics/service.py (aggregated data only — no patient identifiers).

export interface ResourceAggregate {
  resource_code: string;
  name: string;
  category: 'BED' | 'EQUIPMENT';
  is_critical: boolean;
  hospitals_reporting: number;
  hospitals_stale_or_unknown: number;
  total_capacity: number;
  operational_capacity: number;
  occupied: number;
  reserved: number;
  available: number;
  occupancy_pct: number | null;
}

export interface HospitalCounts {
  total: number;
  verified: number;
  by_status: Record<string, number>;
  reporting_fresh: number;
  reporting_partially_stale: number;
  not_reporting: number;
}

/** Integration health counts keyed by HEALTHY / DELAYED / SILENT / NEVER_CONNECTED / REVOKED. */
export type IntegrationCounts = Record<string, number>;
/** Referral counts keyed by ReferralStatus. */
export type ReferralCounts = Record<string, number>;

export interface DistrictRow {
  district_id: string;
  code: string;
  name: string;
  division: string | null;
  hospitals_verified: number;
  not_reporting: number;
  data_freshness_pct: number | null;
  icu_available: number | null;
  icu_operational: number | null;
  shortage_hospitals: number;
}

export interface StateOverview {
  state_code: string;
  generated_at: string;
  hospitals: HospitalCounts;
  resources: ResourceAggregate[];
  data_freshness_pct: number | null;
  doctors_on_duty: number;
  districts: DistrictRow[];
  integrations: IntegrationCounts;
  referrals_24h: ReferralCounts;
}

export interface HospitalDetailRow {
  hospital_id: string;
  code: string;
  name: string;
  hospital_type: string;
  verification_status: string;
  is_synthetic: boolean;
  location: { lat: number; lon: number };
  resources_fresh: number;
  resources_stale: number;
  last_report_minutes_ago: number | null;
  shortages: string[];
}

export interface DistrictOverview {
  district: { id: string; code: string; name: string; division: string | null };
  generated_at: string;
  hospitals: HospitalCounts;
  resources: ResourceAggregate[];
  data_freshness_pct: number | null;
  doctors_on_duty: number;
  hospitals_detail: HospitalDetailRow[];
  integrations: IntegrationCounts;
  referrals_24h: ReferralCounts;
}

export interface ShortageRow {
  hospital_id: string;
  hospital: string;
  district: string;
  resource_code: string;
  resource: string;
  status: string;
  available: number;
  operational_capacity: number;
  severity: 'CRITICAL' | 'LOW';
}

export interface NoDataRow {
  hospital_id: string;
  hospital: string;
  district: string;
  resource_code: string;
  resource: string;
  status: 'STALE' | 'UNKNOWN';
  last_report: string | null;
}

export interface ShortagesResponse {
  generated_at: string;
  threshold_ratio: number;
  shortages: ShortageRow[];
  no_data: NoDataRow[];
}

export interface TrendPoint {
  bucket: string;
  operational_capacity: number;
  occupied: number;
  available: number;
  stale_hospitals: number;
}

export interface TrendsResponse {
  resource_code: string;
  hours: number;
  points: TrendPoint[];
}
