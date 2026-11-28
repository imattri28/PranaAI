// Display labels for hospital enumerations (mirrors backend/prana/hospitals/models.py).

export const HOSPITAL_TYPES = [
  'MEDICAL_COLLEGE', 'SUPER_SPECIALTY', 'DISTRICT_HOSPITAL', 'SUB_DISTRICT_HOSPITAL', 'COMMUNITY_HEALTH_CENTRE',
  'PRIMARY_HEALTH_CENTRE', 'MULTI_SPECIALTY', 'NURSING_HOME', 'CLINIC', 'OTHER',
] as const;

export const OWNERSHIP_TYPES = ['PUBLIC', 'PRIVATE', 'CHARITABLE', 'ARMED_FORCES', 'PUBLIC_PRIVATE_PARTNERSHIP', 'OTHER'] as const;

export const HOSPITAL_TYPE_LABEL: Record<string, string> = {
  MEDICAL_COLLEGE: 'Medical college hospital',
  SUPER_SPECIALTY: 'Super-specialty hospital',
  DISTRICT_HOSPITAL: 'District hospital',
  SUB_DISTRICT_HOSPITAL: 'Sub-district hospital',
  COMMUNITY_HEALTH_CENTRE: 'Community health centre',
  PRIMARY_HEALTH_CENTRE: 'Primary health centre',
  MULTI_SPECIALTY: 'Multi-specialty hospital',
  NURSING_HOME: 'Nursing home',
  CLINIC: 'Clinic',
  OTHER: 'Other facility',
};

export const OWNERSHIP_LABEL: Record<string, string> = {
  PUBLIC: 'Government',
  PRIVATE: 'Private',
  CHARITABLE: 'Charitable / trust',
  ARMED_FORCES: 'Armed forces',
  PUBLIC_PRIVATE_PARTNERSHIP: 'Public–private partnership',
  OTHER: 'Other',
};

export const typeLabel = (t: string) => HOSPITAL_TYPE_LABEL[t] ?? t;
export const ownershipLabel = (o: string) => OWNERSHIP_LABEL[o] ?? o;

/** Pretty-print an E.164 Indian number for display; keep the raw value for tel: links. */
export function displayPhone(p: string | null | undefined): string {
  if (!p) return '';
  const m = p.match(/^\+91(\d{10})$/);
  if (m) return `+91 ${m[1].slice(0, 5)} ${m[1].slice(5)}`;
  return p;
}
