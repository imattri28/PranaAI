import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet, useLocation } from 'react-router-dom';
import { ORG_SIGN_IN, PLATFORM_SIGN_IN, RequireRole } from '@/lib/auth';
import { FullPageSpinner } from '@/components/ui';
import { ADMIN_NAV, CareLayout, COMMAND_NAV, PortalLayout, PublicLayout } from './layouts';
import { AdminOnly, HospitalPortalLayout, HospitalProvider } from '@/features/hospital/context';
import { RouteError } from './RouteError';

const page = (loader: () => Promise<{ default: ComponentType }>) => {
  const C = lazy(loader);
  return <Suspense fallback={<FullPageSpinner />}><C /></Suspense>;
};

const STAFF = ['HOSPITAL_ADMIN', 'HOSPITAL_STAFF'] as const;
const AUTHORITY = ['STATE_AUTHORITY', 'DISTRICT_AUTHORITY', 'PLATFORM_ADMIN'] as const;

/** Old links (/login) keep working, including the notice/from state passed by other pages. */
function LegacyLoginRedirect() {
  const location = useLocation();
  return <Navigate to={ORG_SIGN_IN} replace state={location.state} />;
}

const PATIENT_ONLY = (node: ReactNode) => <RequireRole roles={['PATIENT']} loginPath="/care/login">{node}</RequireRole>;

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
          { path: 'sign-in', element: page(() => import('@/features/auth/SignIn')) },
          { path: 'platform-admin/login', element: page(() => import('@/features/auth/SignIn')) },
          { path: 'login', element: <LegacyLoginRedirect /> },
          // One patient entry point: emergency is a mode of Find Care (call buttons need no sign-in).
          { path: 'emergency', element: <Navigate to="/care?mode=emergency" replace /> },
          { path: 'accept-invite', element: page(() => import('@/features/auth/AcceptInvite')) },
          { path: '*', element: page(() => import('@/features/public/NotFound')) },
        ],
      },
      {
        path: 'care',
        element: <CareLayout />,
        children: [
          // Find Care starts with patient sign-in (mobile OTP) so the intake can be prefilled and sent to a hospital.
          { index: true, element: PATIENT_ONLY(page(() => import('@/features/care/FindCare'))) },
          { path: 'login', element: page(() => import('@/features/care/CareLogin')) },
          { path: 'results', element: PATIENT_ONLY(page(() => import('@/features/care/Results'))) },
          { path: 'hospitals/:id', element: PATIENT_ONLY(page(() => import('@/features/care/CareHospital'))) },
          { path: 'emergency', element: <Navigate to="/care?mode=emergency" replace /> },
          {
            element: <RequireRole roles={['PATIENT']} loginPath="/care/login"><Outlet /></RequireRole>,
            children: [
              { path: 'referrals', element: page(() => import('@/features/care/Referrals')) },
              { path: 'records', element: page(() => import('@/features/care/Records')) },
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
          <RequireRole roles={[...STAFF]} loginPath={ORG_SIGN_IN}>
            <HospitalProvider>
              <HospitalPortalLayout />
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
          { path: 'appointments', element: page(() => import('@/features/hospital/Appointments')) },
          { path: 'history', element: page(() => import('@/features/hospital/History')) },
          { path: 'analytics', element: page(() => import('@/features/hospital/Analytics')) },
          { path: 'integrations', element: <AdminOnly>{page(() => import('@/features/hospital/Integrations'))}</AdminOnly> },
          { path: 'staff', element: <AdminOnly>{page(() => import('@/features/hospital/Staff'))}</AdminOnly> },
          { path: 'profile', element: page(() => import('@/features/hospital/Profile')) },
          { path: 'publishing', element: <AdminOnly>{page(() => import('@/features/hospital/Publishing'))}</AdminOnly> },
        ],
      },
      {
        path: 'command',
        element: <RequireRole roles={[...AUTHORITY]} loginPath={ORG_SIGN_IN}><PortalLayout title="Command centre" nav={COMMAND_NAV} /></RequireRole>,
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
        element: <RequireRole roles={['PLATFORM_ADMIN']} loginPath={PLATFORM_SIGN_IN}><PortalLayout title="Platform administration" nav={ADMIN_NAV} /></RequireRole>,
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
          <RequireRole roles={['HOSPITAL_ADMIN', 'HOSPITAL_STAFF', ...AUTHORITY]} loginPath={ORG_SIGN_IN}>
            <PortalLayout title="Account" nav={[]} />
          </RequireRole>
        ),
        children: [{ index: true, element: page(() => import('@/features/auth/AccountSecurity')) }],
      },
    ],
  },
]);
