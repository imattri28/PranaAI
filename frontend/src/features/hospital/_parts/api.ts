/**
 * Hospital-portal data layer: response shapes not covered by lib/types, query keys and shared queries.
 * Every key starts with ['hospital', hospitalId] so a tenant switch or a broad invalidation is one call.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get, qs } from '@/lib/api';
import { useCatalogue } from '@/lib/hooks';
import type { DoctorRow, Hospital, Referral, ReferralStatus, ResourceState } from '@/lib/types';

// ---------------------------------------------------------------- shapes
export interface HospitalProfile extends Hospital {
  hfr_id?: string | null;
  verified_at?: string | null;
  is_active?: boolean;
}

export interface Department {
  id: string;
  specialty_code: string;
  name: string;
  phone: string | null;
  is_active: boolean;
}

export interface StaffMember {
  assignment_id: string;
  user_id: string;
  full_name: string;
  email: string | null;
  role: 'HOSPITAL_ADMIN' | 'HOSPITAL_STAFF';
  status: string;
  mfa_enabled: boolean;
  granted_at: string;
}

export type IntegrationHealth = 'HEALTHY' | 'DELAYED' | 'SILENT' | 'NEVER_CONNECTED' | 'REVOKED';

export interface IntegrationClient {
  id: string;
  hospital_id: string;
  name: string;
  kind: 'REST_API' | 'HMIS_AGENT';
  vendor: string | null;
  key_prefix: string;
  scopes: string[];
  status: string;
  health: IntegrationHealth;
  expected_interval_minutes: number;
  last_used_at: string | null;
  last_success_at: string | null;
  last_error_at: string | null;
  last_error: string | null;
  expires_at: string | null;
  created_at: string;
  events_24h: Partial<Record<EventStatus, number>>;
}

export type ImportKind = 'RESOURCES' | 'SERVICES' | 'DOCTORS' | 'SCHEDULES';

export interface ImportBatch {
  id: string;
  kind: ImportKind;
  filename: string;
  status: 'PREVIEWED' | 'COMMITTED' | 'DISCARDED' | 'FAILED';
  row_count: number;
  error_count: number;
  errors: { line: number; errors: string[] }[];
  rows: ({ line: number } & Record<string, unknown>)[] | null;
  result: Record<string, unknown> | null;
  created_at: string;
  committed_at: string | null;
}

export type EventStatus = 'APPLIED' | 'DUPLICATE' | 'REJECTED' | 'OUTDATED';

export interface ResourceEvent {
  id: string;
  resource_code: string;
  source: string;
  source_ref: string | null;
  external_event_id: string | null;
  status: EventStatus;
  error_code: string | null;
  error_message: string | null;
  payload: Partial<Record<'total_capacity' | 'occupied' | 'reserved' | 'out_of_service' | 'available', number | null>> & { notes?: string | null };
  previous: (Partial<Record<'total_capacity' | 'occupied' | 'reserved' | 'out_of_service' | 'version', number>> & { reported_at?: string | null }) | null;
  resulting_version: number | null;
  source_timestamp: string | null;
  received_at: string;
}

export interface AnalyticsResource {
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

export interface HospitalAnalytics {
  hospital_id: string;
  hospitals: { total: number; verified: number; reporting_fresh: number; reporting_partially_stale: number; not_reporting: number };
  resources: AnalyticsResource[];
  data_freshness_pct: number | null;
  doctors_on_duty: number;
  referrals_7d: Partial<Record<ReferralStatus, number>>;
  update_events_7d: Partial<Record<EventStatus, number>>;
}

export interface TrendPoint {
  bucket: string;
  operational_capacity: number;
  occupied: number;
  available: number;
  stale_hospitals: number;
}

// ---------------------------------------------------------------- constants mirrored from the backend
export const INTEGRATION_SCOPES = [
  { value: 'resources:write', label: 'Write bed & equipment counts' },
  { value: 'resources:read', label: 'Read back current counts' },
  { value: 'services:write', label: 'Write service status' },
  { value: 'doctors:write', label: 'Write doctor roster' },
  { value: 'schedules:write', label: 'Write duty schedules' },
] as const;

export const CSV_COLUMNS: Record<ImportKind, string[]> = {
  RESOURCES: ['resource_code', 'total_capacity', 'occupied', 'reserved', 'out_of_service', 'notes'],
  SERVICES: ['service_code', 'status', 'is_24x7', 'notes'],
  DOCTORS: ['full_name', 'registration_number', 'specialty_code', 'registration_council', 'qualification', 'phone', 'email', 'designation'],
  SCHEDULES: ['registration_number', 'kind', 'starts_at', 'ends_at', 'registration_council', 'notes'],
};

export const SHIFT_KINDS = [
  { value: 'ON_DUTY', label: 'On duty' },
  { value: 'ON_CALL', label: 'On call' },
  { value: 'EMERGENCY_COVER', label: 'Emergency cover' },
  { value: 'LEAVE', label: 'Leave' },
  { value: 'UNAVAILABLE', label: 'Unavailable' },
] as const;

export const DECLINE_REASONS = [
  { value: 'NO_BED', label: 'No suitable bed' },
  { value: 'NO_SPECIALIST', label: 'Specialist not available' },
  { value: 'NO_EQUIPMENT', label: 'Required equipment not available' },
  { value: 'NOT_APPROPRIATE', label: 'Not appropriate for this facility' },
  { value: 'REFER_ELSEWHERE', label: 'Better served elsewhere' },
  { value: 'OTHER', label: 'Other (explain in the note)' },
] as const;

// ---------------------------------------------------------------- query keys
export const hk = {
  all: (id: string) => ['hospital', id] as const,
  profile: (id: string) => ['hospital', id, 'profile'] as const,
  resources: (id: string) => ['hospital', id, 'resources'] as const,
  departments: (id: string) => ['hospital', id, 'departments'] as const,
  doctors: (id: string) => ['hospital', id, 'doctors'] as const,
  shifts: (id: string, start?: string, end?: string) =>
    (start ? ['hospital', id, 'shifts', start, end] : ['hospital', id, 'shifts']) as readonly unknown[],
  referrals: (id: string, status?: string) =>
    (status ? ['hospital', id, 'referrals', status] : ['hospital', id, 'referrals']) as readonly unknown[],
  integrations: (id: string) => ['hospital', id, 'integrations'] as const,
  imports: (id: string) => ['hospital', id, 'imports'] as const,
  events: (id: string, filters?: Record<string, unknown>) =>
    (filters ? ['hospital', id, 'events', filters] : ['hospital', id, 'events']) as readonly unknown[],
  analytics: (id: string) => ['hospital', id, 'analytics'] as const,
  trends: (id: string, code?: string, hours?: number) =>
    (code ? ['hospital', id, 'trends', code, hours] : ['hospital', id, 'trends']) as readonly unknown[],
  staff: (id: string) => ['hospital', id, 'staff'] as const,
};

/** Mutable copy of a key for APIs typed as unknown[][] (useLiveInvalidation). */
export const k = (key: readonly unknown[]): unknown[] => [...key];

// ---------------------------------------------------------------- shared queries
export function useProfile(id: string) {
  return useQuery({ queryKey: hk.profile(id), queryFn: () => get<HospitalProfile>(`/hospitals/${id}`) });
}

export function useResources(id: string) {
  return useQuery({
    queryKey: hk.resources(id),
    queryFn: async () => (await get<{ items: ResourceState[] }>(`/hospitals/${id}/resources`)).items,
  });
}

export function useDepartments(id: string) {
  return useQuery({ queryKey: hk.departments(id), queryFn: () => get<Department[]>(`/hospitals/${id}/departments`) });
}

export function useDoctors(id: string) {
  return useQuery({
    queryKey: hk.doctors(id),
    queryFn: async () => (await get<{ items: DoctorRow[] }>(`/hospitals/${id}/doctors`)).items,
  });
}

const URGENCY_RANK: Record<Referral['urgency'], number> = { EMERGENCY: 0, URGENT: 1, ROUTINE: 2 };

/** Open requests (SUBMITTED + ACKNOWLEDGED), emergencies first, then oldest first. */
export function useOpenReferrals(id: string, refetchInterval: number | false = 30_000) {
  return useQuery({
    queryKey: hk.referrals(id, 'OPEN'),
    refetchInterval,
    queryFn: async () => {
      const [a, b] = await Promise.all([
        get<{ items: Referral[]; total: number }>(`/hospitals/${id}/referrals${qs({ status: 'SUBMITTED', limit: 200 })}`),
        get<{ items: Referral[]; total: number }>(`/hospitals/${id}/referrals${qs({ status: 'ACKNOWLEDGED', limit: 200 })}`),
      ]);
      const items = [...a.items, ...b.items].filter((r) => r.status === 'SUBMITTED' || r.status === 'ACKNOWLEDGED');
      items.sort((x, y) => URGENCY_RANK[x.urgency] - URGENCY_RANK[y.urgency]
        || new Date(x.created_at).getTime() - new Date(y.created_at).getTime());
      return { items, total: a.total + b.total };
    },
  });
}

/** Catalogue lookups by code, with readable fallbacks while the catalogue loads. */
export function useNames() {
  const cat = useCatalogue();
  return useMemo(() => {
    const d = cat.data;
    const rt = new Map(d?.resource_types.map((r) => [r.code, r]) ?? []);
    const sp = new Map(d?.specialties.map((s) => [s.code, s.name]) ?? []);
    const sv = new Map(d?.service_types.map((s) => [s.code, s]) ?? []);
    const fallback = (c: string) => c.replace(/_/g, ' ').toLowerCase().replace(/^./, (m) => m.toUpperCase());
    return {
      catalogue: d,
      isLoading: cat.isLoading,
      resourceType: (c: string) => rt.get(c),
      resource: (c: string) => rt.get(c)?.name ?? fallback(c),
      specialty: (c: string | null | undefined) => (c ? sp.get(c) ?? fallback(c) : '—'),
      service: (c: string) => sv.get(c)?.name ?? fallback(c),
    };
  }, [cat.data, cat.isLoading]);
}
