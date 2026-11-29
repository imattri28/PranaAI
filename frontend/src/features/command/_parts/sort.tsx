import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';

export type SortDir = 'asc' | 'desc';
export type SortValue = string | number | null | undefined;

/**
 * Client-side sorting for small aggregated tables. Null values always sort last so "no data" never
 * masquerades as the smallest number.
 */
export function useSort<T, K extends string>(rows: T[], accessors: Record<K, (r: T) => SortValue>, initial: { key: K; dir: SortDir }) {
  const [sort, setSort] = useState(initial);
  const sorted = useMemo(() => {
    const get = accessors[sort.key];
    const factor = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      const na = va === null || va === undefined;
      const nb = vb === null || vb === undefined;
      if (na && nb) return 0;
      if (na) return 1;
      if (nb) return -1;
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * factor;
      return String(va).localeCompare(String(vb), 'en-IN') * factor;
    });
    // accessors are expected to be stable per render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);
  const toggle = (key: K) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  return { sorted, sort, toggle };
}

export function SortHeader<K extends string>({ label, sortKey, sort, onSort, align = 'left' }:
  { label: ReactNode; sortKey: K; sort: { key: K; dir: SortDir }; onSort: (k: K) => void; align?: 'left' | 'right' }) {
  const active = sort.key === sortKey;
  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th scope="col" aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={align === 'right' ? 'text-right' : undefined}>
      <button type="button" onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 uppercase tracking-wide hover:text-[var(--text-main)] ${active ? 'text-[var(--text-main)]' : ''}`}>
        {label}<Icon className="size-3" aria-hidden />
      </button>
    </th>
  );
}
