import React from 'react';
import {
  Activity,
  Ambulance,
  ArrowRight,
  BedDouble,
  Building2,
  CalendarClock,
  ChevronRight,
  HeartPulse,
  MapPinned,
  Moon,
  Phone,
  Shield,
  Siren,
  Stethoscope,
  Sun,
  UserRound,
  Waves,
} from 'lucide-react';

function StatusPill({ label, tone = 'teal' }) {
  const tones = {
    teal: 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/40 dark:text-teal-200 dark:border-teal-800',
    amber: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800',
    rose: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-800',
    slate: 'bg-slate-100 dark:bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-[var(--text-muted)] border-slate-200 dark:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:border-[var(--border)]',
  };
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${tones[tone] || tones.teal}`}>
      {label}
    </span>
  );
}

export default function LandingPage({
  onPatientSignIn,
  onStaffSignIn,
  onExplore,
  theme = 'light',
  onToggleTheme,
}) {
  const features = [
    {
      icon: UserRound,
      title: 'Patient access',
      text: 'Sign in to start triage, review records, and keep emergency actions in one place across devices.',
    },
    {
      icon: Activity,
      title: 'Triage workflows',
      text: 'Capture symptoms through guided forms and conversational support to prepare clear intake details for care teams.',
    },
    {
      icon: BedDouble,
      title: 'Bed coordination',
      text: 'View facility availability signals and coordinate emergency bed holds through the existing hospital network flow.',
    },
    {
      icon: CalendarClock,
      title: 'Clinic workflows',
      text: 'Support routine care with OPD booking, reception day sheets, encounters, and billing tools for staff.',
    },
    {
      icon: Ambulance,
      title: 'Ambulance tracking',
      text: 'Monitor ambulance movement and mission context in staff tools to keep handoffs informed and timely.',
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-main)]">
      <div className="border-b border-rose-200/80 bg-rose-50 dark:border-rose-900/40 dark:bg-rose-950/40">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-3 text-sm text-rose-950 dark:text-rose-100 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <p className="flex items-start gap-2 font-medium">
            <Siren className="mt-0.5 h-4 w-4 flex-shrink-0 text-rose-700 dark:text-rose-300" aria-hidden="true" />
            <span>
              In a medical emergency, call{' '}
              <a href="tel:112" className="font-bold underline decoration-rose-400 underline-offset-2 hover:text-rose-700 dark:hover:text-rose-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded">112</a>
              {' '}or{' '}
              <a href="tel:108" className="font-bold underline decoration-rose-400 underline-offset-2 hover:text-rose-700 dark:hover:text-rose-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded">108</a>
              {' '}immediately.
            </span>
          </p>
          <p className="text-xs text-rose-800/90 dark:text-rose-200/80">This site supports coordination and does not replace emergency services.</p>
        </div>
      </div>

      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[color:var(--bg-page)]/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <a href="/" className="flex items-center gap-3 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600" aria-label="Prana AI home">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 text-white shadow-sm">
              <HeartPulse className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2 leading-none">
                <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-[var(--text-main)]">Prana AI</span>
                <span className="rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-teal-800 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-200">Health Grid</span>
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-[var(--text-muted)]">Mountain Health Grid coordination</p>
            </div>
          </a>

          <nav className="hidden items-center gap-1 md:flex" aria-label="Landing">
            <a href="#features" className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 dark:text-[var(--text-muted)] hover:bg-white dark:bg-slate-900 hover:text-slate-900 dark:text-[var(--text-main)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:text-slate-300 dark:hover:bg-slate-100 dark:bg-slate-800 dark:hover:text-white">Features</a>
            <a href="#network" className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 dark:text-[var(--text-muted)] hover:bg-white dark:bg-slate-900 hover:text-slate-900 dark:text-[var(--text-main)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:text-slate-300 dark:hover:bg-slate-100 dark:bg-slate-800 dark:hover:text-white">Network</a>
            <a href="#access" className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 dark:text-[var(--text-muted)] hover:bg-white dark:bg-slate-900 hover:text-slate-900 dark:text-[var(--text-main)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:text-slate-300 dark:hover:bg-slate-100 dark:bg-slate-800 dark:hover:text-white">Access</a>
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-[var(--border)] bg-white dark:bg-slate-900 p-2 text-slate-700 dark:text-[var(--text-muted)] shadow-sm transition hover:bg-slate-50 dark:bg-slate-800/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-100 dark:bg-slate-800"
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label="Toggle light/dark theme"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button type="button" onClick={onPatientSignIn} className="hidden rounded-xl border border-slate-300 dark:border-[var(--border)] bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-semibold text-slate-800 dark:text-[var(--text-main)] shadow-sm transition hover:border-teal-300 hover:text-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 sm:inline-flex dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-100 dark:bg-slate-800">
              Patient portal
            </button>
            <button type="button" onClick={onStaffSignIn} className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900">
              <Shield className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Staff sign in</span><span className="sm:hidden">Staff</span>
            </button>
          </div>
        </div>
      </header>

      <main>
        <section className="relative overflow-hidden">
          <div className="absolute inset-0 -z-10 bg-[radial-gradient(circle_at_top_left,rgba(13,148,136,0.10),transparent_35%),radial-gradient(circle_at_80%_20%,rgba(15,23,42,0.06),transparent_30%)]" />
          <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:px-8 lg:py-20">
            <div className="animate-[fadeUp_.5s_ease-out] motion-reduce:animate-none">
              <div className="mb-5 flex flex-wrap gap-2">
                <StatusPill label="Patient & staff access" />
                <StatusPill label="Live coordination tools" tone="slate" />
              </div>
              <h1 className="max-w-2xl text-4xl font-extrabold tracking-tight text-slate-900 dark:text-[var(--text-main)] sm:text-5xl lg:text-6xl">
                Connected care for every moment that matters
              </h1>
              <p className="mt-5 max-w-2xl text-base leading-relaxed text-slate-700 dark:text-[var(--text-muted)] sm:text-lg">
                Prana AI brings triage, bed coordination, clinic reception, records, and ambulance visibility into one
                calm workspace for patients and care teams across the Mountain Health Grid.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
                <button type="button" onClick={onPatientSignIn} className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2">
                  Patient portal
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button type="button" onClick={onStaffSignIn} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-[var(--border)] bg-white dark:bg-slate-900 px-5 py-3 text-sm font-semibold text-slate-800 dark:text-[var(--text-main)] shadow-sm transition hover:border-teal-300 hover:text-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-100 dark:bg-slate-800">
                  <Building2 className="h-4 w-4" aria-hidden="true" />
                  ER / clinic staff
                </button>
                <a href="#features" className="inline-flex items-center justify-center gap-1 rounded-xl px-3 py-3 text-sm font-semibold text-teal-800 hover:text-teal-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:text-teal-300 dark:hover:text-teal-200">
                  See how it works <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </a>
              </div>
              <ul className="mt-8 grid gap-3 text-sm text-slate-700 dark:text-[var(--text-muted)] sm:grid-cols-2">
                <li className="flex items-center gap-2"><Shield className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />Secure sign-in for patients and staff</li>
                <li className="flex items-center gap-2"><MapPinned className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />Facility and route visibility in-app</li>
                <li className="flex items-center gap-2"><Stethoscope className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />Emergency and routine care workflows</li>
                <li className="flex items-center gap-2"><Phone className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />Direct emergency calling: 112 / 108</li>
              </ul>
            </div>

            <div id="network" className="animate-[fadeUp_.6s_ease-out] motion-reduce:animate-none">
              <div className="rounded-3xl border border-slate-200 dark:border-[var(--border)] bg-white dark:bg-slate-900 p-4 shadow-[0_20px_50px_-20px_rgba(15,23,42,0.25)] sm:p-5">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-teal-800">Network preview</p>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-[var(--text-main)]">Coordinated regional care view</h2>
                  </div>
                  <StatusPill label="Illustrative layout" tone="slate" />
                </div>
                <div className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-[var(--border)] bg-gradient-to-br from-slate-50 via-teal-50/40 to-white p-4">
                  <svg viewBox="0 0 640 360" className="h-auto w-full" role="img" aria-label="Illustrative health network map preview showing connected facilities and routes">
                    <defs>
                      <linearGradient id="route" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0%" stopColor="#0f766e" stopOpacity="0.9" />
                        <stop offset="100%" stopColor="#14b8a6" stopOpacity="0.6" />
                      </linearGradient>
                    </defs>
                    <rect x="0" y="0" width="640" height="360" rx="20" fill="#f8fafc" />
                    <g stroke="#cbd5e1" strokeWidth="1">
                      <path d="M0 60H640M0 120H640M0 180H640M0 240H640M0 300H640" opacity=".35" />
                      <path d="M80 0V360M160 0V360M240 0V360M320 0V360M400 0V360M480 0V360M560 0V360" opacity=".25" />
                    </g>
                    <g fill="none" stroke="#94a3b8" strokeWidth="2" opacity=".5">
                      <path d="M30 250C120 210 150 120 250 130C350 140 360 260 470 220C540 195 580 120 620 90" />
                      <path d="M40 310C150 280 210 230 300 245C390 260 430 320 560 290" />
                    </g>
                    <g stroke="url(#route)" strokeWidth="5" strokeLinecap="round" fill="none">
                      <path d="M140 270C210 220 250 170 320 175C395 180 430 145 500 120" />
                    </g>
                    <g>
                      <circle cx="140" cy="270" r="10" fill="#f43f5e" />
                      <circle cx="140" cy="270" r="18" fill="#f43f5e" opacity=".15" />
                      <text x="160" y="276" fontSize="14" fill="#334155" fontWeight="600">Incident origin</text>
                    </g>
                    {[
                      { x: 320, y: 175, label: 'Facility A', status: 'Capacity signals' },
                      { x: 500, y: 120, label: 'Facility B', status: 'Routing target' },
                      { x: 420, y: 255, label: 'Clinic site', status: 'OPD workflow' },
                      { x: 240, y: 110, label: 'ER desk', status: 'Staff coordination' },
                    ].map((n) => (
                      <g key={n.label}>
                        <circle cx={n.x} cy={n.y} r="9" fill="#0f766e" />
                        <circle cx={n.x} cy={n.y} r="16" fill="#14b8a6" opacity=".18" />
                        <rect x={n.x + 14} y={n.y - 22} rx="8" width="132" height="36" fill="white" stroke="#e2e8f0" />
                        <text x={n.x + 24} y={n.y - 6} fontSize="13" fill="#0f172a" fontWeight="700">{n.label}</text>
                        <text x={n.x + 24} y={n.y + 8} fontSize="11" fill="#475569">{n.status}</text>
                      </g>
                    ))}
                    <g>
                      <rect x="36" y="24" rx="12" width="220" height="74" fill="white" stroke="#e2e8f0" />
                      <text x="52" y="48" fontSize="12" fill="#0f766e" fontWeight="700">Operational snapshot (demo labels)</text>
                      <text x="52" y="68" fontSize="12" fill="#334155">Triage intake • Bed coordination</text>
                      <text x="52" y="86" fontSize="12" fill="#334155">Clinic flow • Ambulance visibility</text>
                    </g>
                  </svg>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-slate-200 dark:border-[var(--border)] bg-slate-50 dark:bg-slate-800/60 p-3">
                    <p className="text-xs font-semibold text-slate-500 dark:text-[var(--text-muted)]">Priority handling</p>
                    <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-[var(--text-main)]">Emergency signals highlighted</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-[var(--border)] bg-slate-50 dark:bg-slate-800/60 p-3">
                    <p className="text-xs font-semibold text-slate-500 dark:text-[var(--text-muted)]">Care pathways</p>
                    <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-[var(--text-main)]">Emergency and OPD workflows</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-[var(--border)] bg-slate-50 dark:bg-slate-800/60 p-3">
                    <p className="text-xs font-semibold text-slate-500 dark:text-[var(--text-muted)]">Team visibility</p>
                    <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-[var(--text-main)]">Shared view for staff actions</p>
                  </div>
                </div>
                <p className="mt-3 text-xs text-slate-500 dark:text-[var(--text-muted)]">Preview is illustrative and uses non-sensitive labels only.</p>
              </div>
            </div>
          </div>
        </section>

        <section id="features" className="border-y border-[var(--border)] bg-white/70 dark:bg-slate-900/40">
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-sm font-semibold uppercase tracking-wide text-teal-800">Product features</p>
              <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900 dark:text-[var(--text-main)]">Built around real coordination work</h2>
              <p className="mt-3 text-slate-700 dark:text-[var(--text-muted)]">Core capabilities already in the app, presented in a clearer experience for patients and staff.</p>
            </div>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {features.map((f) => {
                const Icon = f.icon;
                return (
                  <article key={f.title} className="rounded-2xl border border-slate-200 dark:border-[var(--border)] bg-white dark:bg-slate-900 p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md motion-reduce:transform-none">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-100">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <h3 className="mt-4 text-lg font-semibold text-slate-900 dark:text-[var(--text-main)]">{f.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-700 dark:text-[var(--text-muted)]">{f.text}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
          <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
            <div className="rounded-3xl border border-slate-200 dark:border-[var(--border)] bg-slate-900 p-6 text-[var(--text-main)] sm:p-8">
              <div className="inline-flex items-center gap-2 rounded-full border border-rose-400/30 bg-rose-500/10 px-3 py-1 text-xs font-semibold text-rose-200">
                <Siren className="h-3.5 w-3.5" aria-hidden="true" /> Emergency notice
              </div>
              <h2 className="mt-4 text-2xl font-bold">For urgent medical emergencies</h2>
              <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
                Call emergency services first. Use Prana AI to support coordination with facilities and staff once help is on the way or when appropriate.
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <a href="tel:112" className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300">
                  <Phone className="h-4 w-4" aria-hidden="true" /> Call 112
                </a>
                <a href="tel:108" className="inline-flex items-center gap-2 rounded-xl border border-slate-600 bg-slate-100 dark:bg-slate-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-200 dark:hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300">
                  <Phone className="h-4 w-4" aria-hidden="true" /> Call 108
                </a>
              </div>
            </div>

            <div id="access" className="rounded-3xl border border-slate-200 dark:border-[var(--border)] bg-white dark:bg-slate-900 p-6 sm:p-8">
              <p className="text-sm font-semibold uppercase tracking-wide text-teal-800">Get started</p>
              <h2 className="mt-2 text-2xl font-bold text-slate-900 dark:text-[var(--text-main)]">Choose the right workspace</h2>
              <p className="mt-3 text-sm text-slate-700 dark:text-[var(--text-muted)]">Sign in to continue to existing patient or staff tools. Demo data in the app is synthetic where applicable.</p>
              <div className="mt-5 grid gap-3">
                <button type="button" onClick={onPatientSignIn} className="group flex items-center justify-between rounded-2xl border border-slate-200 dark:border-[var(--border)] bg-slate-50 dark:bg-slate-800/60 p-4 text-left transition hover:border-teal-300 hover:bg-teal-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 rounded-lg bg-white dark:bg-slate-900 p-2 text-teal-700 ring-1 ring-slate-200"><UserRound className="h-5 w-5" aria-hidden="true" /></div>
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-[var(--text-main)]">Patient portal</p>
                      <p className="text-sm text-slate-600 dark:text-[var(--text-muted)]">Triage, records, OPD booking, and emergency coordination</p>
                    </div>
                  </div>
                  <ArrowRight className="h-5 w-5 text-[var(--text-muted)] group-hover:text-teal-700" aria-hidden="true" />
                </button>
                <button type="button" onClick={onStaffSignIn} className="group flex items-center justify-between rounded-2xl border border-slate-200 dark:border-[var(--border)] bg-slate-50 dark:bg-slate-800/60 p-4 text-left transition hover:border-teal-300 hover:bg-teal-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 rounded-lg bg-white dark:bg-slate-900 p-2 text-teal-700 ring-1 ring-slate-200"><Building2 className="h-5 w-5" aria-hidden="true" /></div>
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-[var(--text-main)]">ER / clinic staff</p>
                      <p className="text-sm text-slate-600 dark:text-[var(--text-muted)]">Bed grid, reception desk, ambulance tracking, and live coordination</p>
                    </div>
                  </div>
                  <ArrowRight className="h-5 w-5 text-[var(--text-muted)] group-hover:text-teal-700" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </section>

        <section className="border-t border-[var(--border)] bg-white/60 dark:bg-slate-900/30">
          <div className="mx-auto max-w-7xl px-4 py-12 text-center sm:px-6 lg:px-8">
            <Waves className="mx-auto h-8 w-8 text-teal-700" aria-hidden="true" />
            <h2 className="mt-3 text-2xl font-bold text-slate-900 dark:text-[var(--text-main)]">Ready to coordinate care?</h2>
            <p className="mx-auto mt-2 max-w-2xl text-sm text-slate-700 dark:text-[var(--text-muted)]">Access the existing patient and staff tools with a clearer, calmer interface. For emergencies, call 112 or 108 immediately.</p>
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
              <button type="button" onClick={onPatientSignIn} className="rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">Open patient portal</button>
              <button type="button" onClick={onStaffSignIn} className="rounded-xl border border-slate-300 dark:border-[var(--border)] bg-white dark:bg-slate-900 px-5 py-3 text-sm font-semibold text-slate-800 dark:text-[var(--text-main)] hover:border-teal-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">Open staff sign-in</button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border)] bg-slate-950 text-[var(--text-muted)]">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-3 lg:px-8">
          <div>
            <div className="flex items-center gap-2 text-white">
              <HeartPulse className="h-5 w-5 text-teal-400" aria-hidden="true" />
              <span className="text-lg font-bold">Prana AI</span>
            </div>
            <p className="mt-3 text-sm text-[var(--text-muted)]">Mountain Health Grid coordination for triage, bed availability, clinic operations, records, and ambulance visibility.</p>
          </div>
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wide text-[var(--text-main)]">Quick links</h3>
            <ul className="mt-3 space-y-2 text-sm">
              <li><a href="#features" className="hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded">Features</a></li>
              <li><a href="#network" className="hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded">Network preview</a></li>
              <li><a href="#access" className="hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded">Sign in access</a></li>
            </ul>
          </div>
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wide text-[var(--text-main)]">Emergency</h3>
            <p className="mt-3 text-sm text-[var(--text-muted)]">If someone needs urgent medical help now, call emergency services immediately.</p>
            <div className="mt-3 flex gap-3 text-sm font-semibold">
              <a href="tel:112" className="rounded-lg border border-[var(--border)] px-3 py-2 text-white hover:border-rose-400 hover:text-rose-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400">112</a>
              <a href="tel:108" className="rounded-lg border border-[var(--border)] px-3 py-2 text-white hover:border-rose-400 hover:text-rose-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400">108</a>
            </div>
          </div>
        </div>
        <div className="border-t border-[var(--border)] px-4 py-4 text-center text-xs text-slate-500 dark:text-[var(--text-muted)] sm:px-6 lg:px-8">
          Prana AI / Mountain Health Grid. Coordination support interface; not a substitute for professional medical judgment or emergency services.
        </div>
      </footer>
    </div>
  );
}


