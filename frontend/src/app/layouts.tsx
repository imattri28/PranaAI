import clsx from 'clsx';
import { useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity, Bell, Building2, CalendarDays, Eye, FolderHeart, CalendarClock, ClipboardList, Cpu, FileClock, Gauge, HeartPulse, History, Inbox,
  KeyRound, LayoutDashboard, LogOut, Map, Menu, Phone, PlugZap, Search, Settings, Shield, Stethoscope, User, Users, X,
} from 'lucide-react';
import { signInPathFor, useAuth } from '@/lib/auth';
import { get } from '@/lib/api';
import { Badge } from '@/components/ui';

export function Logo({ to = '/' }: { to?: string }) {
  return (
    <Link to={to} className="flex items-center gap-2 font-semibold tracking-tight text-[var(--text-main)]" aria-label="Prana AI home">
      <span className="grid size-8 place-items-center rounded-lg bg-[var(--primary)] text-white"><HeartPulse className="size-4.5" aria-hidden /></span>
      <span>Prana <span className="text-[var(--primary)]">AI</span></span>
    </Link>
  );
}

/** R-09: the 112 / 108 advisory is always visible and never blocks access to emergency contacts. */
export function EmergencyStrip() {
  return (
    <div className="bg-[var(--critical)] text-white">
      <div className="mx-auto flex max-w-7xl items-center justify-center gap-2 px-4 py-1.5 text-xs font-medium sm:text-sm">
        <Phone className="size-3.5" aria-hidden />
        <span>In a medical emergency, call <a className="font-bold underline underline-offset-2" href="tel:112">112</a> / <a className="font-bold underline underline-offset-2" href="tel:108">108</a> now.</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- public site
const publicLinks = [
  { to: '/care', label: 'Find care' },
  { to: '/network', label: 'Hospital network' },
  { to: '/how-it-works', label: 'How it works' },
  { to: '/register-hospital', label: 'For hospitals' },
  { to: '/about', label: 'About' },
  { to: '/contact', label: 'Contact' },
];
const ORG_SIGN_IN_LABEL = 'Hospital & authority sign in';

export function PublicLayout() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-page)]">
      <EmergencyStrip />
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--bg-page)_88%,transparent)] backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4">
          <Logo />
          <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
            {publicLinks.map((l) => (
              <NavLink key={l.to} to={l.to} className={({ isActive }) => clsx('rounded-md px-3 py-2 text-sm font-medium',
                isActive ? 'text-[var(--primary)]' : 'text-[var(--text-muted)] hover:text-[var(--text-main)]')}>{l.label}</NavLink>
            ))}
          </nav>
          <div className="hidden items-center gap-2 md:flex">
            <Link to="/sign-in" className="rounded-md px-3 py-2 text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-main)]">{ORG_SIGN_IN_LABEL}</Link>
            <Link to="/care" className="rounded-[var(--radius-sm)] bg-[var(--primary)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--primary-dark)]">Find care</Link>
            <Link to="/care?mode=emergency" className="rounded-[var(--radius-sm)] bg-[var(--critical)] px-3 py-2 text-sm font-semibold text-white hover:opacity-90" aria-label="Emergency: find emergency care now">SOS</Link>
          </div>
          <button className="rounded-md p-2 md:hidden" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Menu">
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
        {open && (
          <nav className="border-t border-[var(--border)] px-4 py-2 md:hidden" aria-label="Mobile">
            {[{ to: '/care?mode=emergency', label: 'Emergency (SOS)' }, ...publicLinks, { to: '/sign-in', label: ORG_SIGN_IN_LABEL }].map((l) => (
              <Link key={l.to} to={l.to} onClick={() => setOpen(false)} className="block rounded-md px-2 py-2.5 text-sm font-medium text-[var(--text-main)]">{l.label}</Link>
            ))}
          </nav>
        )}
      </header>
      <main className="flex-1"><Outlet /></main>
      <SiteFooter />
    </div>
  );
}

export function SiteFooter() {
  // One discreet line while connected-hospital figures are synthetic (development and pilot environments).
  const sample = useQuery({
    queryKey: ['hospitals', 'directory', 'count'],
    queryFn: () => get<{ total: number; items: { is_synthetic?: boolean }[] }>('/hospitals?limit=1'),
    staleTime: 10 * 60_000,
  });
  const simulated = Boolean(sample.data?.items[0]?.is_synthetic);
  return (
    <footer className="border-t border-[var(--border)] bg-[var(--bg-card)]">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-3">
          <Logo />
          <p className="text-sm text-[var(--text-muted)]">Healthcare resource intelligence for Jammu &amp; Kashmir. Every hospital connected, every resource visible.</p>
        </div>
        <FooterCol title="Patients" links={[['/care', 'Find care'], ['/care?mode=emergency', 'Emergency'], ['/care/login', 'Patient sign in'], ['/network', 'Hospital network']]} />
        <FooterCol title="Hospitals & authorities" links={[['/register-hospital', 'Register a hospital'], ['/sign-in', ORG_SIGN_IN_LABEL], ['/contact', 'Contact']]} />
        <FooterCol title="Legal" links={[['/privacy', 'Privacy policy'], ['/terms', 'Terms of use'], ['/about', 'About Prana AI']]} />
      </div>
      <div className="border-t border-[var(--border)] px-4 py-4 text-center text-xs text-[var(--text-faint)]">
        Prana AI provides decision support only and does not diagnose. Availability is reported by hospitals and is not a booking.
        {simulated && <span className="block pt-1">Connected-hospital figures on this instance are simulated sample data; listed OpenStreetMap hospitals are real.</span>}
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <p className="mb-3 text-sm font-semibold text-[var(--text-main)]">{title}</p>
      <ul className="space-y-2">{links.map(([to, l]) => <li key={to}><Link to={to} className="text-sm text-[var(--text-muted)] hover:text-[var(--primary)]">{l}</Link></li>)}</ul>
    </div>
  );
}

// ---------------------------------------------------------------- patient app (mobile-first)
export function CareLayout() {
  const { user } = useAuth();
  const unread = useQuery({
    queryKey: ['notifications', 'unread'], enabled: !!user, refetchInterval: 60_000,
    queryFn: () => get<{ unread: number }>('/notifications?unread_only=true&limit=1'),
  });
  const tabs = [
    { to: '/care', label: 'Find care', Icon: Search, end: true },
    { to: '/care/referrals', label: 'Requests', Icon: ClipboardList },
    { to: '/care/records', label: 'Records', Icon: FolderHeart },
    { to: '/care/notifications', label: 'Alerts', Icon: Bell, badge: unread.data?.unread },
    { to: user ? '/care/profile' : '/care/login', label: user ? 'Profile' : 'Sign in', Icon: User },
  ];
  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-page)] pb-16 md:pb-0">
      <EmergencyStrip />
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg-card)]">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
          <Logo to="/care" />
          <nav className="hidden gap-1 md:flex" aria-label="Patient">
            {tabs.map((t) => (
              <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => clsx('flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium',
                isActive ? 'bg-[var(--primary-light)] text-[var(--primary-ink)]' : 'text-[var(--text-muted)] hover:text-[var(--text-main)]')}>
                <t.Icon className="size-4" aria-hidden />{t.label}{!!t.badge && <Badge tone="danger">{t.badge}</Badge>}
              </NavLink>
            ))}
          </nav>
          <Link to="/care?mode=emergency" className="rounded-[var(--radius-sm)] bg-[var(--critical)] px-3 py-1.5 text-sm font-semibold text-white">Emergency</Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6"><Outlet /></main>
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-[var(--border)] bg-[var(--bg-card)] md:hidden" aria-label="Patient tabs">
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => clsx('relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium',
            isActive ? 'text-[var(--primary)]' : 'text-[var(--text-faint)]')}>
            <t.Icon className="size-5" aria-hidden />{t.label}
            {!!t.badge && <span className="absolute right-[28%] top-1 size-2 rounded-full bg-[var(--critical)]" aria-label={`${t.badge} unread`} />}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

// ---------------------------------------------------------------- portals (hospital / command / admin)
export interface NavItem { to: string; label: string; Icon: typeof Gauge; end?: boolean; adminOnly?: boolean }

export const HOSPITAL_NAV: NavItem[] = [
  { to: '/hospital', label: 'Overview', Icon: LayoutDashboard, end: true },
  { to: '/hospital/beds', label: 'Beds', Icon: Activity },
  { to: '/hospital/equipment', label: 'Equipment', Icon: Cpu },
  { to: '/hospital/services', label: 'Services & departments', Icon: Stethoscope },
  { to: '/hospital/doctors', label: 'Doctors', Icon: Users },
  { to: '/hospital/schedules', label: 'Duty schedules', Icon: CalendarClock },
  { to: '/hospital/requests', label: 'Patient requests', Icon: Inbox },
  { to: '/hospital/appointments', label: 'OPD visits', Icon: CalendarDays },
  { to: '/hospital/integrations', label: 'Integrations', Icon: PlugZap, adminOnly: true },
  { to: '/hospital/history', label: 'Update history', Icon: History },
  { to: '/hospital/analytics', label: 'Analytics', Icon: Gauge },
  { to: '/hospital/staff', label: 'Staff', Icon: Shield, adminOnly: true },
  { to: '/hospital/profile', label: 'Hospital profile', Icon: Building2 },
  { to: '/hospital/publishing', label: 'Public listing', Icon: Eye, adminOnly: true },
];

export const COMMAND_NAV: NavItem[] = [
  { to: '/command', label: 'State overview', Icon: LayoutDashboard, end: true },
  { to: '/command/map', label: 'Capacity map', Icon: Map },
  { to: '/command/districts', label: 'District comparison', Icon: ClipboardList },
  { to: '/command/shortages', label: 'Shortages', Icon: Activity },
  { to: '/command/reporting', label: 'Reporting health', Icon: FileClock },
];

export const ADMIN_NAV: NavItem[] = [
  { to: '/admin', label: 'Platform health', Icon: Gauge, end: true },
  { to: '/admin/hospitals', label: 'Hospital onboarding', Icon: Building2 },
  { to: '/admin/users', label: 'Users & roles', Icon: Users },
  { to: '/admin/integrations', label: 'Integrations', Icon: PlugZap },
  { to: '/admin/audit', label: 'Audit log', Icon: FileClock },
];

export function PortalLayout({ title, nav, headerExtra }: { title: string; nav: NavItem[]; headerExtra?: ReactNode }) {
  const { user, logout, hasRole } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const switches = [
    hasRole('HOSPITAL_ADMIN', 'HOSPITAL_STAFF') && { to: '/hospital', label: 'Hospital portal' },
    hasRole('STATE_AUTHORITY', 'DISTRICT_AUTHORITY', 'PLATFORM_ADMIN') && { to: '/command', label: 'Command centre' },
    hasRole('PLATFORM_ADMIN') && { to: '/admin', label: 'Platform admin' },
  ].filter(Boolean) as { to: string; label: string }[];
  const sidebar = (
    <nav className="flex flex-col gap-0.5 p-3" aria-label={title}>
      {nav.map((n) => (
        <NavLink key={n.to} to={n.to} end={n.end} onClick={() => setOpen(false)} className={({ isActive }) => clsx(
          'flex items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2 text-sm font-medium',
          isActive ? 'bg-[var(--primary-light)] text-[var(--primary-ink)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-card-subtle)] hover:text-[var(--text-main)]')}>
          <n.Icon className="size-4 shrink-0" aria-hidden />{n.label}
        </NavLink>
      ))}
      <div className="my-2 border-t border-[var(--border)]" />
      <NavLink to="/account/security" className="flex items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2 text-sm font-medium text-[var(--text-muted)] hover:bg-[var(--bg-card-subtle)]">
        <KeyRound className="size-4" aria-hidden />Account security
      </NavLink>
      {switches.length > 1 && switches.map((s) => (
        <Link key={s.to} to={s.to} className="flex items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2 text-sm text-[var(--text-muted)] hover:bg-[var(--bg-card-subtle)]">
          <Settings className="size-4" aria-hidden />{s.label}
        </Link>
      ))}
    </nav>
  );
  return (
    <div className="flex min-h-screen bg-[var(--bg-page)]">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-card)] lg:flex">
        <div className="flex h-16 items-center border-b border-[var(--border)] px-5"><Logo /></div>
        <div className="px-5 pt-4 text-xs font-semibold uppercase tracking-wider text-[var(--text-faint)]">{title}</div>
        <div className="flex-1 overflow-y-auto">{sidebar}</div>
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 overflow-y-auto bg-[var(--bg-card)] shadow-[var(--shadow-lg)]">
            <div className="flex h-16 items-center justify-between border-b border-[var(--border)] px-5"><Logo /><button onClick={() => setOpen(false)} aria-label="Close menu"><X className="size-5" /></button></div>
            {sidebar}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg-card)] px-4 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button className="rounded-md p-2 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="size-5" /></button>
            {headerExtra}
          </div>
          <div className="flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-sm font-medium text-[var(--text-main)]">{user?.full_name}</p>
              <p className="text-xs text-[var(--text-faint)]">{user?.email}</p>
            </div>
            <button onClick={async () => { const to = signInPathFor(user); await logout(); navigate(to); }}
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--text-muted)] hover:bg-[var(--bg-card-subtle)]">
              <LogOut className="size-4" aria-hidden /><span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </header>
        <div className="border-b border-[var(--border)] bg-[var(--critical-soft)] px-4 py-1 text-center text-xs text-[var(--critical-ink)] lg:px-8">
          Emergency: 112 / 108 · Figures are hospital-reported; confirm before acting.
        </div>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 lg:px-8"><Outlet /></main>
      </div>
    </div>
  );
}
