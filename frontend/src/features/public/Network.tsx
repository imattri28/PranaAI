import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, ChevronLeft, ChevronRight, Clock3, MapPin, Search } from 'lucide-react';
import { get, qs } from '@/lib/api';
import { useCatalogue, useDocumentTitle } from '@/lib/hooks';
import type { Hospital, Page } from '@/lib/types';
import { Badge, Button, Card, DemoBadge, EmptyState, ErrorState, Field, Input, PageHeader, Select, Spinner } from '@/components/ui';
import { btn } from './_parts/content';
import { HOSPITAL_TYPES, typeLabel } from './_parts/labels';

const PAGE_SIZE = 24;

export default function Network() {
  useDocumentTitle('Hospital network');
  const [params, setParams] = useSearchParams();
  const catalogue = useCatalogue();
  const q = params.get('q') ?? '';
  const district = params.get('district') ?? '';
  const type = params.get('type') ?? '';
  const page = Math.max(0, Number(params.get('page')) || 0);
  const [text, setText] = useState(q);

  const update = (patch: Record<string, string>) => {
    const p = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v ? p.set(k, v) : p.delete(k)));
    if (!('page' in patch)) p.delete('page');
    setParams(p, { replace: true });
  };

  // Debounce free-text search into the URL.
  useEffect(() => {
    if (text.trim() === q) return;
    const t = setTimeout(() => update({ q: text.trim() }), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  useEffect(() => { setText(q); }, [q]);

  const list = useQuery({
    queryKey: ['hospitals', 'directory', { q, district, type, page }],
    queryFn: () => get<Page<Hospital>>(`/hospitals${qs({ q: q || undefined, district: district || undefined, hospital_type: type || undefined, limit: PAGE_SIZE, offset: page * PAGE_SIZE })}`),
    placeholderData: keepPreviousData,
  });
  const total = list.data?.total ?? 0;
  const pages = Math.ceil(total / PAGE_SIZE);
  const filtered = !!(q || district || type);

  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <PageHeader eyebrow="Hospital network" title="Verified hospitals in Jammu & Kashmir"
        description="Every facility listed here has been checked by the Prana AI onboarding team. Availability shown on each profile is reported by the hospital itself and may be out of date."
        actions={<Link to="/register-hospital" className={btn('secondary', 'sm')}>Register your hospital</Link>} />

      <Card className="mb-6 p-4">
        <form role="search" className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]" onSubmit={(e) => { e.preventDefault(); update({ q: text.trim() }); }}>
          <Field label="Search by name or town" htmlFor="net-q">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-faint)]" aria-hidden />
              <Input id="net-q" type="search" value={text} onChange={(e) => setText(e.target.value)} maxLength={100} className="pl-9" placeholder="e.g. Anantnag" />
            </div>
          </Field>
          <Field label="District" htmlFor="net-d">
            <Select id="net-d" value={district} onChange={(e) => update({ district: e.target.value })} disabled={catalogue.isPending}>
              <option value="">All districts</option>
              {(catalogue.data?.districts ?? []).map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
            </Select>
          </Field>
          <Field label="Facility type" htmlFor="net-t">
            <Select id="net-t" value={type} onChange={(e) => update({ type: e.target.value })}>
              <option value="">All types</option>
              {HOSPITAL_TYPES.map((t) => <option key={t} value={t}>{typeLabel(t)}</option>)}
            </Select>
          </Field>
        </form>
      </Card>

      <div aria-live="polite" aria-busy={list.isFetching}>
        {list.isPending ? <Spinner label="Loading hospitals" />
          : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} />
            : list.data.items.length === 0 ? (
              <Card>
                <EmptyState icon={<Building2 className="size-8" aria-hidden />} title={filtered ? 'No hospitals match your search' : 'No verified hospitals yet'}
                  action={filtered ? <Button variant="secondary" onClick={() => { setText(''); setParams({}, { replace: true }); }}>Clear filters</Button> : undefined}>
                  {filtered ? 'Try a different name, or choose another district.' : 'Hospitals appear here once their registration has been verified.'}
                </EmptyState>
              </Card>
            ) : (
              <>
                <p className="mb-3 text-sm text-[var(--text-muted)]">{total} {total === 1 ? 'hospital' : 'hospitals'}{filtered ? ' match' : ' listed'}</p>
                <ul className={`grid gap-4 sm:grid-cols-2 lg:grid-cols-3 ${list.isPlaceholderData ? 'opacity-60' : ''}`}>
                  {list.data.items.map((h) => <HospitalTile key={h.id} h={h} />)}
                </ul>
                {pages > 1 && (
                  <nav className="mt-6 flex items-center justify-center gap-3" aria-label="Pagination">
                    <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => update({ page: String(page - 1) })} icon={<ChevronLeft className="size-4" aria-hidden />}>Previous</Button>
                    <span className="text-sm text-[var(--text-muted)]">Page {page + 1} of {pages}</span>
                    <Button variant="secondary" size="sm" disabled={page + 1 >= pages} onClick={() => update({ page: String(page + 1) })}>Next<ChevronRight className="size-4" aria-hidden /></Button>
                  </nav>
                )}
              </>
            )}
      </div>
    </div>
  );
}

function HospitalTile({ h }: { h: Hospital }) {
  const offered = h.services.filter((s) => s.status !== 'UNAVAILABLE');
  return (
    <li>
      <Card as="article" className="flex h-full flex-col p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="primary">{typeLabel(h.hospital_type)}</Badge>
          {h.is_24x7 && <Badge tone="info" icon={<Clock3 className="size-3.5" aria-hidden />}>24×7</Badge>}
          <DemoBadge show={h.is_synthetic} />
        </div>
        <h2 className="mt-3 font-semibold text-[var(--text-main)]">
          <Link to={`/hospitals/${h.id}`} className="hover:text-[var(--primary)] hover:underline">{h.name}</Link>
        </h2>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-[var(--text-muted)]"><MapPin className="size-4 shrink-0" aria-hidden />{h.city}, {h.district.name}</p>
        {offered.length > 0 && (
          <p className="mt-3 line-clamp-2 text-xs text-[var(--text-faint)]">{offered.slice(0, 5).map((s) => s.name).join(' · ')}{offered.length > 5 ? ` · +${offered.length - 5} more` : ''}</p>
        )}
        <div className="mt-auto flex flex-wrap gap-2 pt-4">
          <Link to={`/hospitals/${h.id}`} className={btn('secondary', 'sm')}>View profile</Link>
          {(h.emergency_phone || h.phone) && <a href={`tel:${h.emergency_phone ?? h.phone}`} className={btn('ghost', 'sm')}>Call</a>}
        </div>
      </Card>
    </li>
  );
}
