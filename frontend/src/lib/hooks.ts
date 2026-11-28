import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, openStream } from './api';
import type { Catalogue, Hospital } from './types';

export function useCatalogue() {
  return useQuery({ queryKey: ['catalogue'], queryFn: () => get<Catalogue>('/catalogue'), staleTime: 60 * 60_000 });
}

export function useMyHospitals(enabled = true) {
  return useQuery({
    queryKey: ['my-hospitals'], enabled,
    queryFn: async () => (await get<{ items: Hospital[] }>('/my/hospitals')).items,
  });
}

/** Subscribe to live events and invalidate the given query keys when matching topics arrive. */
export function useLiveInvalidation(topics: string[], keys: unknown[][], enabled = true) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let dispose: (() => void) | undefined;
    let cancelled = false;
    openStream((topic) => {
      if (topics.includes(topic)) keys.forEach((k) => qc.invalidateQueries({ queryKey: k }));
    }).then((d) => { if (cancelled) d(); else dispose = d; });
    return () => { cancelled = true; dispose?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, JSON.stringify(topics), JSON.stringify(keys)]);
}

export function useDocumentTitle(title: string) {
  useEffect(() => { document.title = title ? `${title} · Prana AI` : 'Prana AI'; }, [title]);
}
