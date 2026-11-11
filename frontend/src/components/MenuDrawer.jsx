import React from 'react';
import { Activity, Ambulance, BedDouble, Calendar, Camera, ChevronRight, FileText, Home, LogOut, MessageSquare, Radio, ShieldAlert, Stethoscope, User, Users, X } from 'lucide-react';

export default function MenuDrawer({
  isOpen,
  onClose,
  role,
  onRoleChange,
  activeTab,
  onChangeTab,
  onOpenVision,
  onOpenLowBandwidth,
  onOpenLogin,
  staffToken,
  patientToken,
  onSignOut,
  onGoHome,
}) {
  if (!isOpen) return null;

  const handleNav = (tab, targetRole = 'patient') => {
    onRoleChange(targetRole);
    onChangeTab(tab);
    onClose();
  };

  const link = (tab, targetRole, Icon, label, sub, tone = 'teal') => {
    const active = activeTab === tab && role === targetRole;
    const activeCls = tone === 'rose' ? 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-100' : 'border-teal-300 bg-teal-50 text-teal-900 dark:border-teal-800 dark:bg-teal-950/30 dark:text-teal-100';
    return (
      <button
        onClick={() => handleNav(tab, targetRole)}
        className={`flex w-full items-center justify-between rounded-xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${active ? activeCls : 'border-transparent hover:border-[var(--border)] hover:bg-slate-50 dark:hover:bg-slate-800/60'}`}
      >
        <div className="flex items-center gap-3">
          <Icon className="h-4 w-4 text-slate-500 dark:text-[var(--text-muted)]" aria-hidden="true" />
          <div>
            <div className="text-sm font-semibold">{label}</div>
            <div className="text-xs text-[var(--text-muted)]">{sub}</div>
          </div>
        </div>
        <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
      </button>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Navigation menu" onClick={onClose}>
      <div className="flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-[var(--border)] bg-[var(--bg-card)] p-5 shadow-2xl sm:rounded-l-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-5 flex items-center justify-between border-b border-[var(--border)] pb-4">
          <div>
            <h3 className="text-base font-bold text-[var(--text-main)]">Navigation</h3>
            <p className="text-xs text-[var(--text-muted)]">Prana AI / Mountain Health Grid</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:hover:bg-slate-100 dark:bg-slate-800 dark:hover:text-white" aria-label="Close menu">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-5 rounded-xl border border-[var(--border)] bg-slate-50 p-3 dark:bg-slate-900/40">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">Workspace</div>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => { onRoleChange('patient'); onChangeTab('triage'); onClose(); }} className={`rounded-lg px-3 py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${role === 'patient' ? 'bg-teal-700 text-white' : 'border border-[var(--border)] bg-white text-slate-700 dark:bg-slate-100 dark:bg-slate-800 dark:text-[var(--text-main)]'}`}>
              <span className="inline-flex items-center gap-1.5"><User className="h-3.5 w-3.5" /> Patient</span>
            </button>
            <button type="button" onClick={() => { onRoleChange('hospital'); onChangeTab('er'); onClose(); }} className={`rounded-lg px-3 py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${role === 'hospital' ? 'bg-slate-100 dark:bg-slate-800 text-white dark:bg-slate-100 dark:text-slate-900' : 'border border-[var(--border)] bg-white text-slate-700 dark:bg-slate-100 dark:bg-slate-800 dark:text-[var(--text-main)]'}`}>
              <span className="inline-flex items-center gap-1.5"><ShieldAlert className="h-3.5 w-3.5" /> Staff</span>
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <button onClick={() => { onGoHome?.(); onClose(); }} className="mb-2 flex w-full items-center gap-3 rounded-xl border border-[var(--border)] bg-white p-3 text-left text-sm font-semibold text-[var(--text-main)] hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-slate-900 dark:hover:bg-slate-100 dark:bg-slate-800">
            <Home className="h-4 w-4" /> Public landing page
          </button>

          <div className="px-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">Patient services</div>
          {link('triage', 'patient', Activity, 'Emergency triage & routing', 'Symptom intake, facility ranking, bed hold flow', 'rose')}
          {link('opd', 'patient', Calendar, 'OPD booking', 'Schedule routine consultations and tokens')}
          {link('records', 'patient', FileText, 'Health locker & records', 'Visits, bills, and patient records')}
          {link('chat', 'patient', MessageSquare, 'AI conversational triage', 'Guided symptom conversation')}
          {link('circle', 'patient', Users, 'Family circle', 'Contacts and emergency sharing tools')}

          <div className="px-1 pt-4 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">Staff workspace</div>
          {link('er', 'hospital', BedDouble, 'ER trauma & bed grid', 'Live locks, telemetry, capacity view', 'rose')}
          {link('clinic', 'hospital', Stethoscope, 'Clinic reception desk', 'Day sheet, check-ins, encounters, billing')}
          {link('ambulance', 'hospital', Ambulance, 'Ambulance tracking', 'Fleet visibility and mission context', 'rose')}
          {link('records', 'hospital', FileText, 'Patient registry', 'Records and billing lookup')}

          <div className="px-1 pt-4 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">Utilities</div>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => { onClose(); onOpenLowBandwidth?.(); }} className="rounded-xl border border-[var(--border)] bg-white p-3 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-slate-900 dark:hover:bg-slate-100 dark:bg-slate-800">
              <Radio className="mb-1 h-4 w-4 text-amber-600" />
              <div className="text-xs font-semibold">2G / SMS mode</div>
              <div className="text-[10px] text-[var(--text-muted)]">Low-bandwidth support</div>
            </button>
            <button onClick={() => { onClose(); onOpenVision?.(); }} className="rounded-xl border border-[var(--border)] bg-white p-3 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-slate-900 dark:hover:bg-slate-100 dark:bg-slate-800">
              <Camera className="mb-1 h-4 w-4 text-teal-700" />
              <div className="text-xs font-semibold">Crowd vision</div>
              <div className="text-[10px] text-[var(--text-muted)]">Waiting-room analysis tool</div>
            </button>
          </div>
        </div>

        <div className="mt-6 border-t border-[var(--border)] pt-4">
          {staffToken || patientToken ? (
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-teal-700 dark:text-teal-300">{staffToken ? 'Staff session active' : 'Patient session active'}</span>
              <button onClick={() => { onSignOut(); onClose(); }} className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 hover:text-rose-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded dark:text-rose-300">
                <LogOut className="h-3.5 w-3.5" /> Sign out
              </button>
            </div>
          ) : (
            <button onClick={() => { onClose(); onOpenLogin?.(); }} className="w-full rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
              Sign in
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

