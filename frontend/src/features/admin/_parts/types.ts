import type { Hospital } from '@/lib/types';

export type VerificationStatus = Hospital['verification_status'];

/** schemas.HospitalAdminView */
export interface AdminHospital extends Hospital {
  registration_number: string | null;
  hfr_id: string | null;
  verified_at: string | null;
  is_active: boolean;
  created_at: string;
  /** The OpenStreetMap listing this registration claims, if any. */
  claimed_listing?: {
    id: string; name: string; source: string; source_ref: string; url: string | null;
    distance_m: number | null; far: boolean; linked: boolean;
  } | null;
}

export interface Applicant { full_name: string; email: string; phone: string; designation: string }

export interface VerificationEntry {
  id: string;
  from_status: VerificationStatus | null;
  to_status: VerificationStatus;
  notes: string | null;
  evidence: { applicant?: Applicant; [k: string]: unknown } | null;
  decided_by: string | null;
  decided_at: string;
}

export interface VerificationResult {
  hospital_id: string;
  verification_status: VerificationStatus;
  applicant_invited: boolean;
  invite_url: string | null;
}

export interface InviteResult { user_id: string; status: string; invite_url: string | null }

export interface AdminUserRole {
  id: string;
  role: string;
  hospital: string | null;
  district: string | null;
  state_code: string | null;
}

export interface AdminUser {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  status: string;
  mfa_enabled: boolean;
  last_login_at: string | null;
  created_at: string;
  roles: AdminUserRole[];
}

export interface AuditEntry {
  id: number;
  occurred_at: string;
  actor_type: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  hospital_id: string | null;
  request_id: string | null;
  ip: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  meta: Record<string, unknown> | null;
  hash: string;
}

export interface AuditVerifyResult { ok: boolean; first_broken_id: number | null }

export interface IntegrationHealth {
  id: string;
  hospital_id: string;
  name: string;
  kind: 'REST_API' | 'HMIS_AGENT' | string;
  vendor: string | null;
  key_prefix: string;
  scopes: string[];
  status: string;
  health: 'HEALTHY' | 'DELAYED' | 'SILENT' | 'NEVER_CONNECTED' | 'REVOKED' | string;
  expected_interval_minutes: number;
  last_used_at: string | null;
  last_success_at: string | null;
  last_error_at: string | null;
  last_error: string | null;
  expires_at: string | null;
  created_at: string;
  events_24h: Record<string, number>;
}

export interface HealthCheck { ok: boolean; latency_ms?: number; migration?: string | null; error?: string }
export interface HealthResponse {
  status: 'ok' | 'degraded';
  version: string;
  environment: string;
  checks: Record<string, HealthCheck>;
}
