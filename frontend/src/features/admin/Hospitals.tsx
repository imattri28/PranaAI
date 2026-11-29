import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, ChevronRight, Search } from 'lucide-react';
import { Card, DemoBadge, EmptyState, ErrorState, Field, Input, PageHeader, Select, Spinner, Table, Tabs } from '@/components/ui';
import { get, qs } from '@/lib/api';
import { useCatalogue, useDocumentTitle } from '@/lib/hooks';
import { dateTime, humanize } from '@/lib/format';
import type { Page } from '@/lib/types';
import { adminKeys, useHospitalCount, VERIFICATION_STATUSES } from './_parts/data';
import type { AdminHospital, VerificationStatus } from './_parts/types';
import { Pagination, verificationLabel, VerificationChip } from './_parts/ui';

const LIMIT = 25;
type TabValue = VerificationStatus | 'ALL';

function TabLabel({ status }: { status: VerificationStatus }) {
  const c = useHospitalCount(status);
  return <>{verificationLabel(status)}{c.data !== undefined && <span className="ml-1.5 tabular-nums text-[var(--text-faint)]">{c.data}</span>}</>;
}

export default function Hospitals() {
  useDocumentTitle('Hospital onboarding');
  const navigate = useNavigate();
  const cat = useCatalogue();
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') ?? 'PENDING') as TabValue;
  const district = params.get('district') ?? '';
  const q = params.get('q') ?? '';
  const offset = Number(params.get('offset') ?? 0) || 0;
  const [search, setSearch] = useState(q);

  const update = (patch: Record<string, string | number | null>) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v === null || v === '' ? next.delete(k) : next.set(k, String(v))));
    if (!('offset' in patch)) next.delete('offset');
    setParams(next, { replace: true });
  };

  // Debounce the search box into the URL.
  useEffect(() => {
    if (search === q) return;
    const t = setTimeout(() => update({ q: search.trim() || null }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const listParams = { status: status === 'ALL' ? undefined : status, q: q || undefined, district: district || undefined, limit: LIMIT, offset };
  const list = useQuery({
    queryKey: adminKeys.hospitalList(listParams),
    queryFn: () => get<Page<AdminHospital>>(`/admin/hospitals${qs(listParams)}`),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader eyebrow="Platform administration" title="Hospital onboarding"
        description="Review registration applications, verify facilities and manage suspensions. Only verified hospitals appear to patients and in capacity totals." />
      <div className="mb-4 overflow-x-auto">
        <Tabs<TabValue> value={status} onChange={(v) => update({ status: v })}
          items={[...VERIFICATION_STATUSES.map((s) => ({ value: s as TabValue, label: <TabLabel status={s} /> })), { value: 'ALL', label: 'All' }]} />
      </div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="w-full max-w-sm">
          <Field label="Search" htmlFor="h-search">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-faint)]" aria-hidden />
              <Input id="h-search" type="search" className="pl-9" placeholder="Name, city or code" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </Field>
        </div>
        <div className="w-56">
          <Field label="District" htmlFor="h-district">
            <Select id="h-district" value={district} onChange={(e) => update({ district: e.target.value })}>
              <option value="">All districts</option>
              {(cat.data?.districts ?? []).map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
            </Select>
          </Field>
        </div>
      </div>
      <Card>
        {list.isLoading ? <Spinner label="Loading hospitals" />
          : list.isError ? <div className="p-5"><ErrorState error={list.error} onRetry={() => list.refetch()} /></div>
            : !list.data?.items.length ? (
              <EmptyState title={status === 'PENDING' && !q && !district ? 'No applications waiting' : 'No hospitals match'} icon={<Building2 className="size-8" aria-hidden />}>
                {status === 'PENDING' && !q && !district ? 'New registrations submitted through the public form will appear here.' : 'Try another status, district or search term.'}
              </EmptyState>
            ) : (
              <>
                <Table className={list.isPlaceholderData ? 'opacity-60' : undefined}>
                  <thead>
                    <tr><th scope="col">Hospital</th><th scope="col">District</th><th scope="col">Type</th><th scope="col">Ownership</th><th scope="col">Status</th><th scope="col">Registered</th><th scope="col"><span className="sr-only">Open</span></th></tr>
                  </thead>
                  <tbody>
                    {list.data.items.map((h) => (
                      <tr key={h.id} className="cursor-pointer hover:bg-[var(--bg-card-subtle)]" onClick={() => navigate(`/admin/hospitals/${h.id}`)}>
                        <td>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Link to={`/admin/hospitals/${h.id}`} className="font-medium text-[var(--text-main)] hover:text-[var(--primary)] hover:underline" onClick={(e) => e.stopPropagation()}>{h.name}</Link>
                            <DemoBadge show={h.is_synthetic} />
                          </div>
                          <div className="text-xs text-[var(--text-faint)]">{h.code} · {h.city}</div>
                        </td>
                        <td className="text-[var(--text-muted)]">{h.district.name}</td>
                        <td className="text-xs text-[var(--text-muted)]">{humanize(h.hospital_type)}</td>
                        <td className="text-xs text-[var(--text-muted)]">{humanize(h.ownership)}</td>
                        <td><VerificationChip status={h.verification_status} /></td>
                        <td className="whitespace-nowrap text-xs text-[var(--text-muted)]">{dateTime(h.created_at)}</td>
                        <td className="text-right"><ChevronRight className="inline size-4 text-[var(--text-faint)]" aria-hidden /></td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <Pagination total={list.data.total} limit={LIMIT} offset={offset} onChange={(o) => update({ offset: o })} />
              </>
            )}
      </Card>
    </>
  );
}
