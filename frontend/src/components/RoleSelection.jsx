import React from 'react';
import { ArrowRight, Building2, HeartPulse, Moon, Phone, Shield, Sun, UserRound } from 'lucide-react';

export default function RoleSelection({ onChooseRole, theme = 'light', onToggleTheme }) {
  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-main)]">
      <div className="border-b border-rose-200 bg-rose-50 dark:border-rose-900/40 dark:bg-rose-950/40">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3 text-sm text-rose-900 dark:text-rose-100 sm:px-6">
          <p>
            In a medical emergency, call{' '}
            <a href="tel:112" className="font-bold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded">112</a> or{' '}
            <a href="tel:108" className="font-bold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded">108</a>{' '}immediately.
          </p>
          <Phone className="hidden h-4 w-4 text-rose-700 dark:text-rose-300 sm:block" aria-hidden="true" />
        </div>
      </div>

      <div className="mx-auto flex min-h-[calc(100vh-53px)] max-w-4xl items-center px-4 py-10 sm:px-6">
        <div className="w-full rounded-3xl border border-[var(--border)] bg-[var(--bg-card)] p-6 shadow-lg sm:p-10">
          <div className="flex items-center justify-between gap-3">
            <a href="/" className="inline-flex items-center gap-2 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600" aria-label="Back to home">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 text-white"><HeartPulse className="h-5 w-5" /></div>
              <div>
                <div className="text-lg font-bold text-slate-900 dark:text-[var(--text-main)]">Prana AI</div>
                <div className="text-xs text-[var(--text-muted)]">Mountain Health Grid</div>
              </div>
            </a>
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                className="inline-flex items-center justify-center rounded-xl border border-[var(--border)] bg-white p-2 text-slate-700 shadow-sm transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-100 dark:bg-slate-800"
                title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                aria-label="Toggle light/dark theme"
              >
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            )}
          </div>

          <h1 className="mt-6 text-3xl font-extrabold tracking-tight text-slate-900 dark:text-[var(--text-main)]">Choose how to sign in</h1>
          <p className="mt-2 max-w-2xl text-sm text-[var(--text-muted)]">Select the workspace you need. Patient and staff tools, data, and existing workflows remain unchanged.</p>

          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            <button onClick={() => onChooseRole('patient')} className="group rounded-2xl border border-[var(--border)] bg-slate-50 p-5 text-left transition hover:border-teal-300 hover:bg-teal-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-slate-900/40 dark:hover:bg-teal-950/20">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-teal-700 ring-1 ring-slate-200 dark:bg-slate-100 dark:bg-slate-800 dark:text-teal-300 dark:ring-slate-700"><UserRound className="h-5 w-5" /></div>
              <div className="mt-4 flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-[var(--text-main)]">Patient portal</h2>
                  <p className="mt-1 text-sm text-[var(--text-muted)]">Triage, bed coordination, OPD booking, records, and family tools.</p>
                </div>
                <ArrowRight className="mt-1 h-5 w-5 text-[var(--text-muted)] group-hover:text-teal-700" />
              </div>
            </button>

            <button onClick={() => onChooseRole('hospital')} className="group rounded-2xl border border-[var(--border)] bg-slate-50 p-5 text-left transition hover:border-teal-300 hover:bg-teal-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-slate-900/40 dark:hover:bg-teal-950/20">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-slate-700 ring-1 ring-slate-200 dark:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700"><Building2 className="h-5 w-5" /></div>
              <div className="mt-4 flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-[var(--text-main)]">ER / clinic staff</h2>
                  <p className="mt-1 text-sm text-[var(--text-muted)]">Bed grid, clinic reception, patient registry, and ambulance tracking.</p>
                </div>
                <ArrowRight className="mt-1 h-5 w-5 text-[var(--text-muted)] group-hover:text-teal-700" />
              </div>
            </button>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-4 text-xs text-[var(--text-faint)]">
            <span className="inline-flex items-center gap-1"><Shield className="h-3.5 w-3.5" /> Existing sign-in and permissions preserved</span>
            <a href="/" className="font-medium text-teal-700 underline underline-offset-2 hover:text-teal-800 dark:text-teal-300">Back to landing page</a>
          </div>
        </div>
      </div>
    </div>
  );
}
