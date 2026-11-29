import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { api, get, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useLiveInvalidation } from '@/lib/hooks';
import type { DistrictOverview, ShortagesResponse, StateOverview, TrendsResponse } from './types';

export const STATE_CODE = 'JK';
const REFRESH_MS = 60_000;

export const analyticsKeys = {
  all: ['analytics'] as const,
  state: (code: string) => ['analytics', 'state', code] as const,
  district: (id: string) => ['analytics', 'district', id] as const,
  shortages: (code: string) => ['analytics', 'shortages', code] as const,
  trends: (districtId: string, resource: string, hours: number) => ['analytics', 'trends', districtId, resource, hours] as const,
};

export interface CommandScope {
  /** Can read statewide analytics (state authority for JK, or platform admin). */
  stateLevel: boolean;
  /** District ids granted through DISTRICT_AUTHORITY roles. */
  districtIds: string[];
  /** True when the user only has district-level access. */
  districtOnly: boolean;
}

export function useCommandScope(): CommandScope {
  const { user } = useAuth();
  return useMemo(() => {
    const roles = user?.roles ?? [];
    const stateLevel = roles.some((r) => r.role === 'PLATFORM_ADMIN' || (r.role === 'STATE_AUTHORITY' && r.state_code === STATE_CODE));
    const districtIds = [...new Set(roles.filter((r) => r.role === 'DISTRICT_AUTHORITY' && r.district_id).map((r) => r.district_id!))];
    return { stateLevel, districtIds, districtOnly: !stateLevel && districtIds.length > 0 };
  }, [user]);
}

/** Re-fetch analytics whenever hospitals report or resources go stale. */
export function useAnalyticsLive() {
  useLiveInvalidation(['resource.updated', 'resource.stale', 'hospital.verification_changed'], [[...analyticsKeys.all]]);
}

export function useStateOverview(enabled = true) {
  return useQuery({
    queryKey: analyticsKeys.state(STATE_CODE), enabled,
    queryFn: () => get<StateOverview>(`/analytics/states/${STATE_CODE}/overview`),
    refetchInterval: REFRESH_MS,
  });
}

export function useDistrictOverview(id: string | undefined) {
  return useQuery({
    queryKey: analyticsKeys.district(id ?? ''), enabled: !!id,
    queryFn: () => get<DistrictOverview>(`/analytics/districts/${id}/overview`),
    refetchInterval: REFRESH_MS,
  });
}

export function useShortages() {
  return useQuery({
    queryKey: analyticsKeys.shortages(STATE_CODE),
    queryFn: () => get<ShortagesResponse>(`/analytics/shortages${qs({ state_code: STATE_CODE })}`),
    refetchInterval: REFRESH_MS,
  });
}

export function useTrends(districtId: string | undefined, resource: string, hours: number) {
  return useQuery({
    queryKey: analyticsKeys.trends(districtId ?? '', resource, hours), enabled: !!districtId,
    queryFn: () => get<TrendsResponse>(`/analytics/trends${qs({ district_id: districtId, resource_code: resource, hours, state_code: STATE_CODE })}`),
    refetchInterval: 5 * REFRESH_MS,
  });
}

export interface AllowedDistricts {
  /** District id list the user may drill into (statewide list or own districts). */
  ids: string[];
  overviews: DistrictOverview[];
  isLoading: boolean;
  /** Errors from individual district requests (others still render). */
  failed: number;
  error: unknown;
  refetch: () => void;
  state: ReturnType<typeof useStateOverview>;
  /** Latest generated_at across loaded overviews. */
  generatedAt: string | null;
}

/**
 * District overviews for every district the user may see. State users get the list from the state overview;
 * district users get their own districts. Requests are bounded by the number of districts in J&K (20).
 */
export function useAllowedDistrictOverviews(): AllowedDistricts {
  const scope = useCommandScope();
  const state = useStateOverview(scope.stateLevel);
  const ids = useMemo(
    () => (scope.stateLevel ? (state.data?.districts ?? []).map((d) => d.district_id) : scope.districtIds).slice(0, 20),
    [scope.stateLevel, scope.districtIds, state.data],
  );
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: analyticsKeys.district(id),
      queryFn: () => get<DistrictOverview>(`/analytics/districts/${id}/overview`),
      refetchInterval: REFRESH_MS,
    })),
  });
  // Keep a stable array identity between renders unless some district's data actually changed.
  const stamp = results.map((r) => r.dataUpdatedAt).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const overviews = useMemo(() => results.flatMap((r) => (r.data ? [r.data] : [])), [stamp]);
  const failedResults = results.filter((r) => r.isError);
  const generatedAt = overviews.reduce<string | null>((acc, o) => (!acc || o.generated_at > acc ? o.generated_at : acc), null);
  return {
    ids, overviews, generatedAt,
    isLoading: (scope.stateLevel && state.isLoading) || results.some((r) => r.isLoading),
    failed: failedResults.length,
    error: state.error ?? failedResults[0]?.error ?? null,
    refetch: () => { if (scope.stateLevel) void state.refetch(); results.forEach((r) => void r.refetch()); },
    state,
  };
}

/** Fetch the district comparison CSV with the bearer token and save it as a file. */
export async function downloadStateCsv() {
  const text = await api<string>(`/analytics/states/${STATE_CODE}/report.csv`, { headers: { Accept: 'text/csv' } });
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `prana-${STATE_CODE.toLowerCase()}-districts-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
