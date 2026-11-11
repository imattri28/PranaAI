import React from 'react';
import { Lock, LogIn, Shield, UserRound } from 'lucide-react';

export default function LoginRequired({ role = 'patient', onSignIn }) {
  const isPatient = role === 'patient';
  return (
    <div className="mx-auto max-w-xl rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-6 text-center shadow-sm sm:p-8">
      <div className={`mx-auto flex h-12 w-12 items-center justify-center rounded-xl ${isPatient ? 'bg-teal-50 text-teal-700 dark:bg-teal-950/40 dark:text-teal-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'}`}>
        {isPatient ? <UserRound className="h-6 w-6" aria-hidden="true" /> : <Shield className="h-6 w-6" aria-hidden="true" />}
      </div>
      <h2 className="mt-4 text-xl font-bold text-[var(--text-main)]">Sign in required</h2>
      <p className="mt-2 text-sm text-[var(--text-muted)]">
        {isPatient
          ? 'Sign in to access patient triage, OPD booking, health records, and emergency coordination tools.'
          : 'Staff sign-in is required to access the ER bed grid, clinic desk, ambulance tracking, and coordination tools.'}
      </p>
      <div className="mt-5 flex flex-col items-center justify-center gap-3 sm:flex-row">
        <button
          type="button"
          onClick={onSignIn}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
        >
          <LogIn className="h-4 w-4" aria-hidden="true" />
          {isPatient ? 'Patient sign in' : 'Staff sign in'}
        </button>
        <span className="inline-flex items-center gap-1 text-xs text-[var(--text-faint)]"><Lock className="h-3.5 w-3.5" /> Existing account and data access preserved</span>
      </div>
    </div>
  );
}