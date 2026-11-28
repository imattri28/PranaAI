import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { API_BASE, ApiError, get, qs } from '@/lib/api';
import type { Page } from '@/lib/types';
import type { AdminHospital, HealthResponse, IntegrationHealth, VerificationStatus } from './types';

export const adminKeys = {
  hospitals: ['admin', 'hospitals'] as const,
  hospitalList: (p: Record<string, unknown>) => ['admin', 'hospitals', 'list', p] as const,
  hospitalCount: (status: string) => ['admin', 'hospitals', 'count', status] as const,
  hospitalDirectory: ['admin', 'hospitals', 'directory'] as const,
  hospital: (id: string) => ['admin', 'hospitals', 'detail', id] as const,
  verifications: (id: string) => ['admin', 'hospitals', 'verifications', id] as const,
  users: ['admin', 'users'] as const,
  userList: (p: Record<string, unknown>) => ['admin', 'users', 'list', p] as const,
  integrations: ['admin', 'integrations'] as const,
  audit: ['admin', 'audit'] as const,
  auditList: (p: Record<string, unknown>) => ['admin', 'audit', 'list', p] as const,
  health: ['platform', 'health'] as const,
};

/** Mirrors TRANSITIONS in backend/prana/hospitals/service.py. */
export const TRANSITIONS: Record<VerificationStatus, VerificationStatus[]> = {
  PENDING: ['UNDER_REVIEW', 'VERIFIED', 'REJECTED'],
  UNDER_REVIEW: ['VERIFIED', 'REJECTED'],
  VERIFIED: ['SUSPENDED'],
  SUSPENDED: ['VERIFIED', 'REJECTED'],
  REJECTED: ['UNDER_REVIEW'],
};
export const REASON_REQUIRED: VerificationStatus[] = ['REJECTED', 'SUSPENDED'];
export const VERIFICATION_STATUSES: VerificationStatus[] = ['PENDING', 'UNDER_REVIEW', 'VERIFIED', 'SUSPENDED', 'REJECTED'];

export function useHospitalCount(status: VerificationStatus) {
  return useQuery({
    queryKey: adminKeys.hospitalCount(status),
    queryFn: async () => (await get<Page<AdminHospital>>(`/admin/hospitals${qs({ status, limit: 1 })}`)).total,
  });
}

/** Every active hospital (paged 200 at a time) for id → name lookups in admin tables. */
export function useHospitalDirectory() {
  const q = useQuery({
    queryKey: adminKeys.hospitalDirectory,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const out: AdminHospital[] = [];
      for (let offset = 0; offset < 2000; offset += 200) {
        const page = await get<Page<AdminHospital>>(`/admin/hospitals${qs({ limit: 200, offset })}`);
        out.push(...page.items);
        if (out.length >= page.total || page.items.length === 0) break;
      }
      return out;
    },
  });
  const byId = useMemo(() => new Map((q.data ?? []).map((h) => [h.id, h])), [q.data]);
  return { ...q, byId };
}

export function useAdminIntegrations() {
  return useQuery({
    queryKey: adminKeys.integrations,
    queryFn: async () => (await get<{ items: IntegrationHealth[] }>('/admin/integrations')).items,
    refetchInterval: 60_000,
  });
}

/** /health answers 503 with a full body when degraded, so read it directly rather than via api(). */
export function usePlatformHealth() {
  return useQuery({
    queryKey: adminKeys.health,
    refetchInterval: 30_000,
    queryFn: async () => {
      let res: Response;
      try {
        res = await fetch(`${API_BASE}/health`, { headers: { Accept: 'application/json' } });
      } catch {
        throw new ApiError(0, 'NETWORK', 'The API is unreachable.');
      }
      const body = (await res.json().catch(() => null)) as HealthResponse | null;
      if (!body || !body.checks) throw new ApiError(res.status, `HTTP_${res.status}`, 'The health endpoint returned an unexpected response.');
      return { ...body, httpStatus: res.status };
    },
  });
}

/**
 * Copy server-side validation messages onto form fields. Handles both `details.fields` and FastAPI's
 * `details.errors[].loc`. Returns true when at least one field was set.
 */
export function applyServerErrors<T extends FieldValues>(err: unknown, setError: UseFormSetError<T>, fields: readonly Path<T>[]): boolean {
  if (!(err instanceof ApiError)) return false;
  let set = false;
  const assign = (name: string, msg: string) => {
    if ((fields as readonly string[]).includes(name)) { setError(name as Path<T>, { type: 'server', message: msg }); set = true; }
  };
  Object.entries(err.fieldErrors).forEach(([k, v]) => assign(k, String(v)));
  const list = (err.details?.errors ?? []) as { loc?: (string | number)[]; msg?: string }[];
  if (Array.isArray(list)) {
    list.forEach((e) => {
      const name = [...(e.loc ?? [])].reverse().find((x) => typeof x === 'string' && x !== 'body');
      if (typeof name === 'string' && e.msg) assign(name, e.msg.replace(/^Value error, /, ''));
    });
  }
  return set;
}

export function errorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (err instanceof ApiError) return err.message;
  return fallback;
}
