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

// One shared SSE connection per tab, ref-counted across components.
type Listener = (topic: string) => void;
const listeners = new Set<Listener>();
let disposeStream: (() => void) | null = null;
let opening = false;

function retainStream() {
  if (disposeStream || opening) return;
  opening = true;
  openStream((topic) => listeners.forEach((l) => l(topic))).then((d) => {
    opening = false;
    if (listeners.size === 0) d(); else disposeStream = d;
  });
}

function releaseStream() {
  if (listeners.size === 0 && disposeStream) { disposeStream(); disposeStream = null; }
}

/** Subscribe to live events and invalidate the given query keys when matching topics arrive. */
export function useLiveInvalidation(topics: string[], keys: unknown[][], enabled = true) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const l: Listener = (topic) => {
      if (topics.includes(topic)) keys.forEach((k) => qc.invalidateQueries({ queryKey: k }));
    };
    listeners.add(l);
    retainStream();
    return () => { listeners.delete(l); releaseStream(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, JSON.stringify(topics), JSON.stringify(keys)]);
}

export function useDocumentTitle(title: string) {
  useEffect(() => { document.title = title ? `${title} · Prana AI` : 'Prana AI'; }, [title]);
}
