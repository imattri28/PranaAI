import React from 'react';
import { Activity, Calendar, FileText, BedDouble, Stethoscope, PhoneCall } from 'lucide-react';

export default function BottomNav({ activeTab, onChangeTab, role }) {
  return (
    <div className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-slate-900/95 backdrop-blur-md border-t border-slate-800 px-3 py-2 flex items-center justify-around shadow-2xl">
      {role === 'patient' ? (
        <>
          <button
            type="button"
            onClick={() => onChangeTab('triage')}
            className={`flex flex-col items-center gap-1 p-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'triage' ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Activity className="w-5 h-5" />
            <span className="text-[10px]">Triage</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTab('opd')}
            className={`flex flex-col items-center gap-1 p-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'opd' ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Calendar className="w-5 h-5" />
            <span className="text-[10px]">OPD Book</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTab('records')}
            className={`flex flex-col items-center gap-1 p-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'records' ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FileText className="w-5 h-5" />
            <span className="text-[10px]">Records</span>
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={() => onChangeTab('er')}
            className={`flex flex-col items-center gap-1 p-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'er' ? 'text-rose-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BedDouble className="w-5 h-5" />
            <span className="text-[10px]">ER Trauma</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTab('clinic')}
            className={`flex flex-col items-center gap-1 p-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'clinic' ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Stethoscope className="w-5 h-5" />
            <span className="text-[10px]">Clinic Desk</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTab('triage')}
            className={`flex flex-col items-center gap-1 p-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'triage' ? 'text-slate-100' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Activity className="w-5 h-5" />
            <span className="text-[10px]">Triage</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTab('records')}
            className={`flex flex-col items-center gap-1 p-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'records' ? 'text-sky-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FileText className="w-5 h-5" />
            <span className="text-[10px]">Records</span>
          </button>
        </>
      )}

      {/* Emergency SOS Call 112 / 108 */}
      <a
        href="tel:108"
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-md shadow-rose-600/30"
      >
        <PhoneCall className="w-3.5 h-3.5 animate-bounce" />
        <span>108 SOS</span>
      </a>
    </div>
  );
}
