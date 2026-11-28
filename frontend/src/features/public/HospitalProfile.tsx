import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Building2 } from 'lucide-react';
import { ApiError } from '@/lib/api';
import { useDocumentTitle } from '@/lib/hooks';
import { Card, EmptyState, ErrorState, Spinner } from '@/components/ui';
import { btn } from './_parts/content';
import { AvailabilitySection, HospitalHeader, RosterSection, ServicesSection, useHospital } from './_parts/hospital';

export default function HospitalProfile() {
  const { id } = useParams();
  const q = useHospital(id);
  useDocumentTitle(q.data?.name ?? 'Hospital');

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <Link to="/network" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-main)]">
        <ArrowLeft className="size-4" aria-hidden />Hospital network
      </Link>
      {q.isPending ? <Spinner label="Loading hospital" />
        : q.isError ? (
          q.error instanceof ApiError && q.error.status === 404 ? (
            <Card>
              <EmptyState icon={<Building2 className="size-8" aria-hidden />} title="Hospital not found"
                action={<Link to="/network" className={btn('primary')}>Browse the network</Link>}>
                This facility is not listed, or it is not currently verified on Prana AI.
              </EmptyState>
            </Card>
          ) : <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <div className="space-y-5">
            <HospitalHeader hospital={q.data}
              actions={<Link to={`/care/hospitals/${q.data.id}?request=1`} className={btn('primary')}>Ask this hospital to confirm</Link>} />
            <div className="grid gap-5 lg:grid-cols-2">
              <AvailabilitySection hospitalId={q.data.id} />
              <ServicesSection services={q.data.services} />
            </div>
            <RosterSection hospitalId={q.data.id} />
            <p className="text-center text-xs text-[var(--text-faint)]">
              Details on this page are provided by the hospital. Prana AI verifies facilities when they join, but cannot guarantee that availability is current. Always call ahead; in an emergency call 112 or 108.
            </p>
          </div>
        )}
    </div>
  );
}
