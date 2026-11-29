import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { Alert, Button, Card, CardHeader, ErrorState, PageHeader } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { useDocumentTitle } from '@/lib/hooks';
import { useAnalyticsLive, useCommandScope, useDistrictOverview } from './_parts/data';
import { DistrictKpis, HospitalsDetailTable, TrendsCard } from './_parts/district';
import { DataProvenance, IntegrationSummary, LiveDot, PageSkeleton, ResourceTable } from './_parts/ui';

export default function DistrictDetail() {
  const { id } = useParams<{ id: string }>();
  const scope = useCommandScope();
  const q = useDistrictOverview(id);
  useAnalyticsLive();
  useDocumentTitle(q.data ? `${q.data.district.name} district` : 'District');
  const notFound = q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 422);

  return (
    <>
      <Link to={scope.stateLevel ? '/command/districts' : '/command'} className="mb-3 inline-flex items-center gap-1 text-sm text-[var(--text-muted)] hover:text-[var(--text-main)]">
        <ArrowLeft className="size-4" aria-hidden />{scope.stateLevel ? 'All districts' : 'Overview'}
      </Link>
      <PageHeader eyebrow={q.data?.district.division ? `${q.data.district.division} division · ${q.data.district.code}` : 'District'}
        title={q.data ? `${q.data.district.name} district` : 'District'}
        description="Hospital-reported capacity, reporting health and trends. Aggregated data only — no patient identifiers."
        actions={<>
          <span className="self-center"><LiveDot /></span>
          <Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => q.refetch()} loading={q.isFetching && !q.isLoading} disabled={!id}>Refresh</Button>
        </>} />
      {q.isLoading ? <PageSkeleton />
        : notFound ? <Alert tone="warning" title="District not available">This district does not exist or is outside your assigned area.</Alert>
          : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
            : q.data && (
              <div className="space-y-6">
                <DataProvenance generatedAt={q.data.generated_at} />
                <DistrictKpis data={q.data} />
                <Card>
                  <CardHeader title="Hospitals" subtitle="Reporting status per hospital. Unverified hospitals are listed but their capacity is not tracked." />
                  <HospitalsDetailTable rows={q.data.hospitals_detail} />
                </Card>
                <div className="grid gap-6 xl:grid-cols-3">
                  <Card className="xl:col-span-2">
                    <CardHeader title="Resource capacity by type" subtitle="Totals include fresh reports only." />
                    <ResourceTable resources={q.data.resources} />
                  </Card>
                  <IntegrationSummary counts={q.data.integrations} />
                </div>
                <TrendsCard districtId={q.data.district.id} />
              </div>
            )}
    </>
  );
}
