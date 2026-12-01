// Shapes returned by the Prana AI v1 API (kept in sync with backend/prana/*/router.py).

export type Role =
  | 'PATIENT' | 'HOSPITAL_ADMIN' | 'HOSPITAL_STAFF' | 'DISTRICT_AUTHORITY' | 'STATE_AUTHORITY' | 'PLATFORM_ADMIN';

export interface RoleAssignment {
  id: string;
  role: Role;
  hospital_id: string | null;
  district_id: string | null;
  state_code: string | null;
}

export interface User {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  status: string;
  mfa_enabled: boolean;
  roles: RoleAssignment[];
}

export interface Session {
  access_token: string;
  expires_in: number;
  mfa_verified: boolean;
  user: User;
  is_new_user?: boolean;
}

export interface District { id: string; code: string; name: string; division: string | null; state_code?: string }

export type AvailabilityStatus = 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'OUT_OF_SERVICE' | 'STALE' | 'UNKNOWN';

export interface ResourceState {
  resource_code: string;
  name: string;
  category: 'BED' | 'EQUIPMENT' | null;
  total_capacity: number;
  operational_capacity: number;
  occupied: number;
  reserved: number;
  out_of_service: number;
  available: number;
  status: AvailabilityStatus;
  version: number;
  reported_at: string | null;
  received_at: string | null;
  source: string | null;
  age_minutes: number | null;
  freshness_threshold_minutes: number;
  verification_status?: string;
  notes?: string | null;
}

export interface HospitalService {
  service_code: string;
  name: string;
  category: string;
  status: 'AVAILABLE' | 'LIMITED' | 'UNAVAILABLE';
  is_24x7: boolean;
  notes: string | null;
  reported_at: string;
}

export interface Hospital {
  id: string;
  code: string;
  name: string;
  hospital_type: string;
  ownership: string;
  address_line: string;
  city: string;
  pincode: string | null;
  state_code: string;
  district: District;
  location: { lat: number; lon: number };
  phone: string | null;
  emergency_phone: string | null;
  email: string | null;
  website: string | null;
  is_24x7: boolean;
  operating_hours: Record<string, [string, string][]> | null;
  verification_status: 'PENDING' | 'UNDER_REVIEW' | 'VERIFIED' | 'REJECTED' | 'SUSPENDED';
  is_synthetic: boolean;
  services: HospitalService[];
  registration_number?: string | null;
  hfr_id?: string | null;
  verified_at?: string | null;
  is_active?: boolean;
  my_role?: Role;
  created_at?: string;
}

export interface Catalogue {
  districts: District[];
  resource_types: { code: string; name: string; category: 'BED' | 'EQUIPMENT'; default_freshness_minutes: number; is_critical: boolean }[];
  specialties: { code: string; name: string }[];
  service_types: { code: string; name: string; category: string }[];
}

export interface DoctorRow {
  id: string;
  full_name: string;
  specialty_code: string;
  qualification: string | null;
  verification_status: string;
  department_id: string | null;
  designation: string | null;
  availability: { status: string; confirmed: boolean; until: string | null; shift_id?: string };
  registration_number?: string;
  registration_council?: string;
  phone?: string | null;
  email?: string | null;
  is_profile_owner?: boolean;
}

export interface Shift {
  id: string;
  doctor_id: string;
  department_id: string | null;
  kind: 'ON_DUTY' | 'ON_CALL' | 'EMERGENCY_COVER' | 'LEAVE' | 'UNAVAILABLE';
  starts_at: string;
  ends_at: string;
  status: 'SCHEDULED' | 'CONFIRMED' | 'CANCELLED';
  source: string;
  confirmed_at: string | null;
  confirmed_by?: string | null;
  notes: string | null;
}

export type ReferralStatus = 'SUBMITTED' | 'ACKNOWLEDGED' | 'CONFIRMED' | 'DECLINED' | 'EXPIRED' | 'CANCELLED';

export interface Referral {
  id: string;
  reference: string;
  status: ReferralStatus;
  urgency: 'ROUTINE' | 'URGENT' | 'EMERGENCY';
  hospital: { id: string; name: string; phone: string | null; emergency_phone: string | null };
  specialty_code: string | null;
  required_resources: string[];
  required_services: string[];
  patient_note: string | null;
  hospital_note: string | null;
  decline_reason: string | null;
  created_at: string;
  acknowledged_at: string | null;
  responded_at: string | null;
  expires_at: string;
  is_bed_reserved: boolean;
  bed_hold: BedHold;
  assessment: Assessment | null;
  timeline: { from: string | null; to: string; at: string; note: string | null; kind?: ReferralEventKind }[];
  patient?: {
    full_name: string | null; contact_phone: string; phone_verified?: boolean; year_of_birth: number | null;
    approx_age?: number | null; gender: string | null;
  };
}

export type ReferralEventKind = 'STATUS' | 'CONTACTED' | 'INFO_REQUESTED' | 'NOTE' | 'BED_HELD' | 'BED_RELEASED';

export interface BedHold {
  requested: boolean;
  resource_code: string | null;
  resource_name: string | null;
  held_at: string | null;
  expires_at: string | null;
  released_at: string | null;
  release_reason: 'ARRIVED' | 'RELEASED' | 'EXPIRED' | 'NO_SHOW' | null;
  active: boolean;
}

export type Urgency = 'ROUTINE' | 'URGENT' | 'EMERGENCY';

/** A Find Care intake: patient-reported fields, deterministic rule output and (optional) model output, kept apart. */
export interface Assessment {
  id: string;
  created_at: string;
  reported: {
    symptoms_text: string; symptoms_text_en?: string | null; input_mode: 'TEXT' | 'SPEECH'; language: string | null; duration: string | null;
    severity: number | null; age_years: number | null; medical_history: string | null; medications: string | null;
    allergies: string | null;
  };
  rules: { version: string; clinical_review_status: string; red_flags: { code: string; message: string }[] };
  model: {
    provider: string; name: string | null; status: 'OK' | 'UNAVAILABLE' | 'INVALID_OUTPUT' | 'DISABLED';
    latency_ms: number | null; error: string | null;
    extraction: {
      symptoms: { name: string; body_site?: string; onset?: string }[];
      duration_text: string | null; severity_text: string | null; urgency_indicators: string[];
      need_code: string | null; urgency: Urgency; follow_up_questions: string[]; summary_en: string | null;
      language_detected: string | null;
    } | null;
  };
  decision: {
    urgency: Urgency; basis: string[]; model_flagged_emergency?: boolean;
    need: { code: string; label: string; specialty: string | null; services: string[]; resources: string[] } | null;
  };
  disclaimer: string;
  /** Short pre-written reply in the patient's language (never model text); can be read aloud. */
  reply?: AssessmentReply;
}

export type ReplyLanguage = 'en' | 'hi' | 'ur' | 'pa';

export interface AssessmentReply {
  language: ReplyLanguage;
  text: string;
  source: 'template';
  template_version: string;
  /** Non-English templates are drafts until a native-speaking clinician reviews them. */
  translation_status: 'SOURCE' | 'PENDING_NATIVE_REVIEW';
}

export interface MatchResult {
  hospital: Hospital;
  score: number;
  distance_km: number;
  estimated_road_km: number;
  estimated_travel_minutes: number;
  /** "osrm" = road route on the J&K OpenStreetMap network; "estimate" = straight-line estimate. */
  travel_source?: 'osrm' | 'estimate';
  factors: Record<string, { weight: number; value: number; points: number }>;
  resources: ResourceState[];
  specialist_status: string;
  explanation: string[];
}

export interface DiscoverResponse {
  emergency: null | { call: string[]; title: string; messages: string[]; red_flags: string[]; advice: string };
  interpreted_need: { code: string; label: string } | null;
  requirements: { specialty: string | null; services: string[]; resources: string[]; urgency: string };
  results: MatchResult[];
  excluded_count: number;
  radius_km: number;
  /** Real hospitals listed in OpenStreetMap that are not on Prana AI (no availability data). */
  directory: DirectoryFacility[];
  routing: { source: 'osrm' | 'estimate' | null; note: string };
  method: { type: string; ruleset: string; clinical_review_status: string; weights: Record<string, number>; urgency?: string };
  disclaimer: string;
}

export interface DirectoryFacility {
  id: string;
  name: string;
  facility_type: string;
  ownership: 'PUBLIC' | 'PRIVATE' | 'TRUST' | null;
  district: string;
  address: string | null;
  phone: string | null;
  /** Only ever set from a verified official source. */
  emergency_phone?: string | null;
  website: string | null;
  emergency: boolean | null;
  location: { lat: number; lon: number };
  distance_km: number;
  estimated_road_km: number;
  estimated_travel_minutes: number;
  travel_source: 'osrm' | 'estimate';
  source: string;
  source_ref: string;
  attribution: string;
  /** Which details were checked against official sources (null: OpenStreetMap data only). */
  verified?: DirectoryVerification | null;
}

export interface DirectoryVerification {
  fields: string[];
  verified_on: string;
  dataset: string;
  sources: { url: string; fields: string[] }[];
  /** OpenStreetMap values removed because official sources did not confirm them. */
  removed: string[];
}

export interface Ruleset {
  version: string;
  clinical_review_status: string;
  emergency_numbers: Record<string, string>;
  red_flags: { code: string; need: string; message: string; patterns: string[] }[];
  needs: { code: string; label: string; specialty: string | null; services: string[]; resources: string[]; urgency: string }[];
}

export interface NotificationItem {
  id: string; kind: string; title: string; body: string; data: Record<string, string> | null;
  created_at: string; read_at: string | null;
}

export interface Page<T> { items: T[]; total: number; limit?: number; offset?: number }
