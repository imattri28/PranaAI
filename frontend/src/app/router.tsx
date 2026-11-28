import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet } from 'react-router-dom';
import { RequireRole } from '@/lib/auth';
import { FullPageSpinner } from '@/components/ui';
import { ADMIN_NAV, CareLayout, COMMAND_NAV, HOSPITAL_NAV, PortalLayout, PublicLayout } from './layouts';
import { AdminOnly, HospitalProvider, HospitalSwitcher } from '@/features/hospital/context';
import { RouteError } from './RouteError';

const page = (loader: () => Promise<{ default: ComponentType }>) => {
  const C = lazy(loader);
  return <Suspense fallback={<FullPageSpinner />}><C /></Suspense>;
};
const wrap = (node: ReactNode) => <Suspense fallback={<FullPageSpinner />}>{node}</Suspense>;

const STAFF = ['HOSPITAL_ADMIN', 'HOSPITAL_STAFF'] as const;
const AUTHORITY = ['STATE_AUTHORITY', 'DISTRICT_AUTHORITY', 'PLATFORM_ADMIN'] as const;

// Legacy emergency experience (triage, dispatch, ER dashboard, clinic desk) — kept intact.
const LegacyApp = lazy(() => import('../App.jsx'));

export const router = createBrowserRouter([
  {
    errorElement: <RouteError />,
    children: [
      {
        element: <PublicLayout />,
        children: [
          { index: true, element: page(() => import('@/features/public/Home')) },
          { path: 'about', element: page(() => import('@/features/public/About')) },
          { path: 'how-it-works', element: page(() => import('@/features/public/HowItWorks')) },
          { path: 'network', element: page(() => import('@/features/public/Network')) },
          { path: 'hospitals/:id', element: page(() => import('@/features/public/HospitalProfile')) },
          { path: 'register-hospital', element: page(() => import('@/features/public/RegisterHospital')) },
          { path: 'contact', element: page(() => import('@/features/public/Contact')) },
          { path: 'privacy', element: page(() => import('@/features/public/Privacy')) },
          { path: 'terms', element: page(() => import('@/features/public/Terms')) },
          { path: 'login', element: page(() => import('@/features/auth/StaffLogin')) },
          { path: 'accept-invite', element: page(() => import('@/features/auth/AcceptInvite')) },
          { path: '*', element: page(() => import('@/features/public/NotFound')) },
        ],
      },
      { path: 'emergency/*', element: wrap(<LegacyApp />) },
      {
        path: 'care',
        element: <CareLayout />,
        children: [
          { index: true, element: page(() => import('@/features/care/FindCare')) },
          { path: 'login', element: page(() => import('@/features/care/CareLogin')) },
          { path: 'results', element: page(() => import('@/features/care/Results')) },
          { path: 'hospitals/:id', element: page(() => import('@/features/care/CareHospital')) },
          { path: 'emergency', element: <Navigate to="/emergency" replace /> },
          {
            element: <RequireRole roles={['PATIENT']} loginPath="/care/login"><Outlet /></RequireRole>,
            children: [
              { path: 'referrals', element: page(() => import('@/features/care/Referrals')) },
              { path: 'referrals/:id', element: page(() => import('@/features/care/ReferralDetail')) },
              { path: 'notifications', element: page(() => import('@/features/care/Notifications')) },
              { path: 'profile', element: page(() => import('@/features/care/Profile')) },
              { path: 'consent', element: page(() => import('@/features/care/Consent')) },
            ],
          },
        ],
      },
      {
        path: 'hospital',
        element: (
          <RequireRole roles={[...STAFF]} loginPath="/login">
            <HospitalProvider>
              <PortalLayout title="Hospital portal" nav={HOSPITAL_NAV} headerExtra={<HospitalSwitcher />} />
            </HospitalProvider>
          </RequireRole>
        ),
        children: [
          { index: true, element: page(() => import('@/features/hospital/Overview')) },
          { path: 'beds', element: page(() => import('@/features/hospital/Resources')) },
          { path: 'equipment', element: page(() => import('@/features/hospital/Resources')) },
          { path: 'services', element: page(() => import('@/features/hospital/Services')) },
          { path: 'doctors', element: page(() => import('@/features/hospital/Doctors')) },
          { path: 'schedules', element: page(() => import('@/features/hospital/Schedules')) },
          { path: 'requests', element: page(() => import('@/features/hospital/Requests')) },
          { path: 'history', element: page(() => import('@/features/hospital/History')) },
          { path: 'analytics', element: page(() => import('@/features/hospital/Analytics')) },
          { path: 'integrations', element: <AdminOnly>{page(() => import('@/features/hospital/Integrations'))}</AdminOnly> },
          { path: 'staff', element: <AdminOnly>{page(() => import('@/features/hospital/Staff'))}</AdminOnly> },
          { path: 'profile', element: page(() => import('@/features/hospital/Profile')) },
        ],
      },
      {
        path: 'command',
        element: <RequireRole roles={[...AUTHORITY]} loginPath="/login"><PortalLayout title="Command centre" nav={COMMAND_NAV} /></RequireRole>,
        children: [
          { index: true, element: page(() => import('@/features/command/Overview')) },
          { path: 'map', element: page(() => import('@/features/command/CapacityMap')) },
          { path: 'districts', element: page(() => import('@/features/command/Districts')) },
          { path: 'districts/:id', element: page(() => import('@/features/command/DistrictDetail')) },
          { path: 'shortages', element: page(() => import('@/features/command/Shortages')) },
          { path: 'reporting', element: page(() => import('@/features/command/Reporting')) },
        ],
      },
      {
        path: 'admin',
        element: <RequireRole roles={['PLATFORM_ADMIN']} loginPath="/login"><PortalLayout title="Platform administration" nav={ADMIN_NAV} /></RequireRole>,
        children: [
          { index: true, element: page(() => import('@/features/admin/PlatformHealth')) },
          { path: 'hospitals', element: page(() => import('@/features/admin/Hospitals')) },
          { path: 'hospitals/:id', element: page(() => import('@/features/admin/HospitalReview')) },
          { path: 'users', element: page(() => import('@/features/admin/Users')) },
          { path: 'integrations', element: page(() => import('@/features/admin/Integrations')) },
          { path: 'audit', element: page(() => import('@/features/admin/Audit')) },
        ],
      },
      {
        path: 'account/security',
        element: (
          <RequireRole roles={['HOSPITAL_ADMIN', 'HOSPITAL_STAFF', ...AUTHORITY]} loginPath="/login">
            <PortalLayout title="Account" nav={[]} />
          </RequireRole>
        ),
        children: [{ index: true, element: page(() => import('@/features/auth/AccountSecurity')) }],
      },
    ],
  },
]);
