import React from 'react';
import { Activity, Calendar, FileText, BedDouble, Stethoscope, PhoneCall, Ambulance } from 'lucide-react';

export default function BottomNav({ activeTab, onChangeTab, role }) {
  const item = (id, label, Icon, tone = 'teal') => {
    const active = activeTab === id;
    const activeColor = tone === 'rose' ? 'text-rose-600 dark:text-rose-400' : 'text-teal-700 dark:text-teal-400';
    return (
      <button
        type="button"
        onClick={() => onChangeTab(id)}
        className={`flex flex-col items-center gap-1 rounded-xl px-2 py-1.5 text-[10px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${active ? activeColor : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-[var(--text-main)]'}`}
      >
        <Icon className="h-5 w-5" aria-hidden="true" />
        <span>{label}</span>
      </button>
    );
  };

  return (
    <div className="fixed bottom-0 left-0 right-0 z-40 border-t border-[var(--border)] bg-[color:var(--bg-card)]/95 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 shadow-[0_-8px_24px_-16px_rgba(15,23,42,0.35)] backdrop-blur md:hidden">
      <div className="mx-auto flex max-w-xl items-center justify-around gap-1">
        {role === 'patient' ? (
          <>
            {item('triage', 'Triage', Activity, 'rose')}
            {item('opd', 'OPD', Calendar)}
            {item('records', 'Records', FileText)}
          </>
        ) : (
          <>
            {item('er', 'ER Grid', BedDouble, 'rose')}
            {item('clinic', 'Clinic', Stethoscope)}
            {item('ambulance', 'Ambulance', Ambulance, 'rose')}
            {item('records', 'Registry', FileText)}
          </>
        )}
        <a
          href="tel:108"
          className="flex items-center gap-1.5 rounded-full bg-rose-600 px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
          aria-label="Call emergency number 108"
        >
          <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
          <span>108</span>
        </a>
      </div>
    </div>
  );
}

