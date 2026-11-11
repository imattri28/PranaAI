import React from 'react';
import { Activity, Camera, Home, LogIn, LogOut, Menu, Moon, Radio, Sun } from 'lucide-react';

export default function Header({
  role,
  onToggleRole,
  theme,
  onToggleTheme,
  activeTab,
  onChangeTab,
  onOpenVision,
  onOpenLowBandwidth,
  onOpenMenu,
  staffToken,
  patientToken,
  onOpenLogin,
  onSignOut,
  onGoHome,
}) {
  const isPatient = role === 'patient';
  const isAuthed = isPatient ? !!patientToken : !!staffToken;

  const navBtn = (tab, label, tone = 'teal') => {
    const active = activeTab === tab;
    const activeCls = tone === 'rose' ? 'bg-rose-600 text-white' : 'bg-teal-700 text-white';
    return (
      <button
        type="button"
        onClick={() => onChangeTab?.(tab)}
        className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
          active ? activeCls : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-100 dark:bg-slate-800 dark:hover:text-white'
        }`}
      >
        {label}
      </button>
    );
  };

  return (
    <div className="sticky top-0 z-40 border-b border-[var(--border)] bg-[color:var(--bg-page)]/95 backdrop-blur supports-[backdrop-filter]:bg-[color:var(--bg-page)]/85">
      <div className="border-b border-rose-200 bg-rose-50 dark:border-rose-900/40 dark:bg-rose-950/40">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2 text-xs sm:px-6 lg:px-8">
          <p className="text-rose-900 dark:text-rose-100">
            In a medical emergency, call{' '}
            <a href="tel:112" className="font-bold underline decoration-rose-400 underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded">112</a>
            {' '}or{' '}
            <a href="tel:108" className="font-bold underline decoration-rose-400 underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded">108</a>
            {' '}immediately.
          </p>
          <span className="hidden text-rose-800/80 dark:text-rose-200/80 sm:inline">Coordination support, not a substitute for emergency services.</span>
        </div>
      </div>

      <header className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => onGoHome?.()}
            className="flex items-center gap-2 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            aria-label="Go to home page"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-white shadow-sm">
              <Activity className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="text-left leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="text-base font-bold text-slate-900 dark:text-[var(--text-main)]">Prana AI</span>
                <span className="rounded-full border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-200">Health Grid</span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-[var(--text-muted)]">Mountain Health Grid</p>
            </div>
          </button>
          <button type="button" onClick={() => onGoHome?.()} className="hidden items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:text-slate-400 dark:hover:bg-slate-100 dark:bg-slate-800 dark:hover:text-white md:inline-flex">
            <Home className="h-3.5 w-3.5" /> Home
          </button>
        </div>

        <nav className="hidden items-center gap-1 rounded-xl border border-[var(--border)] bg-white/70 p-1 shadow-sm dark:bg-slate-900/60 lg:flex" aria-label="Workspace">
          {isPatient ? (
            <>
              {navBtn('triage', 'Emergency triage', 'rose')}
              {navBtn('opd', 'OPD booking')}
              {navBtn('records', 'Health locker')}
              {navBtn('chat', 'AI chat')}
              {navBtn('circle', 'Family circle')}
            </>
          ) : (
            <>
              {navBtn('er', 'ER bed grid', 'rose')}
              {navBtn('clinic', 'Clinic desk')}
              {navBtn('triage', 'Walk-in triage')}
              {navBtn('records', 'Patient registry')}
              {navBtn('ambulance', 'Ambulance', 'rose')}
            </>
          )}
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <div className="hidden items-center rounded-xl border border-[var(--border)] bg-white p-0.5 shadow-sm dark:bg-slate-900 sm:flex">
            <button type="button" onClick={() => onToggleRole?.('patient')} className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${isPatient ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-100 dark:bg-slate-800'}`}>Patient</button>
            <button type="button" onClick={() => onToggleRole?.('hospital')} className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${!isPatient ? 'bg-slate-100 dark:bg-slate-800 text-white dark:bg-slate-100 dark:text-slate-900' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-100 dark:bg-slate-800'}`}>Staff</button>
          </div>

          <button type="button" onClick={onToggleTheme} className="rounded-xl border border-[var(--border)] bg-white p-2 text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-100 dark:bg-slate-800" title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} aria-label="Toggle theme">
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button type="button" onClick={onOpenVision} className="hidden rounded-xl border border-[var(--border)] bg-white p-2 text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-100 dark:bg-slate-800 sm:inline-flex" title="Crowd vision tool" aria-label="Open crowd vision">
            <Camera className="h-4 w-4" />
          </button>
          <button type="button" onClick={onOpenLowBandwidth} className="hidden rounded-xl border border-[var(--border)] bg-white p-2 text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-100 dark:bg-slate-800 sm:inline-flex" title="Low bandwidth / SMS mode" aria-label="Open low bandwidth mode">
            <Radio className="h-4 w-4" />
          </button>

          {isAuthed ? (
            <button type="button" onClick={onSignOut} className="hidden items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-100 dark:bg-slate-800 sm:inline-flex">
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          ) : (
            <button type="button" onClick={onOpenLogin} className="hidden items-center gap-1.5 rounded-xl bg-teal-700 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 sm:inline-flex">
              <LogIn className="h-3.5 w-3.5" /> Sign in
            </button>
          )}

          <button type="button" onClick={onOpenMenu} className="inline-flex items-center justify-center rounded-xl border border-[var(--border)] bg-white p-2 text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-100 dark:bg-slate-800" aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </button>
        </div>
      </header>
    </div>
  );
}

