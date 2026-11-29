import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { Building2 } from 'lucide-react';
import { useMyHospitals } from '@/lib/hooks';
import type { Hospital, Role } from '@/lib/types';
import { DemoBadge, EmptyState, ErrorState, FullPageSpinner, Badge } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { HOSPITAL_NAV, PortalLayout } from '@/app/layouts';

interface HospitalCtx {
  hospital: Hospital;
  role: Role;
  isAdmin: boolean;
  hospitals: Hospital[];
  select: (id: string) => void;
}

const Ctx = createContext<HospitalCtx | null>(null);
const KEY = 'prana.hospital.selected';

/** Provides the hospital (tenant) the user is currently working in. */
export function HospitalProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const q = useMyHospitals(!!user);
  const [selected, setSelected] = useState<string | null>(() => {
    try { return localStorage.getItem(KEY); } catch { return null; }
  });
  const list = q.data ?? [];
  const hospital = list.find((h) => h.id === selected) ?? list[0];
  useEffect(() => {
    if (hospital) { try { localStorage.setItem(KEY, hospital.id); } catch { /* private mode */ } }
  }, [hospital]);
  const value = useMemo(() => hospital && ({
    hospital, role: hospital.my_role as Role, isAdmin: hospital.my_role === 'HOSPITAL_ADMIN', hospitals: list,
    select: (id: string) => setSelected(id),
  }), [hospital, list]);
  if (q.isLoading) return <FullPageSpinner label="Loading your hospital" />;
  if (q.error) return <div className="p-8"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>;
  if (!value) return <EmptyState title="No hospital access" icon={<Building2 className="size-8" />}>Your account is not linked to a hospital yet. Ask your hospital administrator to invite you.</EmptyState>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useHospital() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useHospital must be used inside HospitalProvider');
  return c;
}

export function HospitalSwitcher() {
  const { hospital, hospitals, select } = useHospital();
  return (
    <div className="flex min-w-0 items-center gap-2">
      {hospitals.length > 1 ? (
        <select aria-label="Select hospital" value={hospital.id} onChange={(e) => select(e.target.value)}
          className="h-9 max-w-[16rem] truncate rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-card)] px-2 text-sm font-medium">
          {hospitals.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
        </select>
      ) : <span className="truncate text-sm font-semibold text-[var(--text-main)]">{hospital.name}</span>}
      {hospital.verification_status !== 'VERIFIED' && <Badge tone="warning">{hospital.verification_status.replace('_', ' ').toLowerCase()}</Badge>}
      <DemoBadge show={hospital.is_synthetic} />
    </div>
  );
}

/** Render children only for hospital admins; staff are redirected to the overview. */
export function AdminOnly({ children }: { children: ReactNode }) {
  const { isAdmin } = useHospital();
  return isAdmin ? <>{children}</> : <Navigate to="/hospital" replace />;
}

/** Portal shell for the hospital: hides admin-only navigation from staff (the API enforces it regardless). */
export function HospitalPortalLayout() {
  const { isAdmin } = useHospital();
  return <PortalLayout title="Hospital portal" nav={HOSPITAL_NAV.filter((n) => isAdmin || !n.adminOnly)}
    headerExtra={<HospitalSwitcher />} />;
}
