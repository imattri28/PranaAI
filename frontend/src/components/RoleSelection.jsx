import React from 'react';
import { ShieldAlert, ArrowRight, Mail, User } from 'lucide-react';

export default function RoleSelection({ onChooseRole }) {
  return (
    <div className="min-h-screen bg-slate-950 flex flex-col font-sans text-slate-100">
      {/* Safety banner */}
      <div id="safety" className="bg-gradient-to-r from-rose-800 via-rose-700 to-rose-800 text-white py-2 px-4 text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2">
        <span className="w-2 h-2 rounded-full bg-white animate-ping inline-block" />
        <span>In a medical emergency, call <strong className="underline text-white font-black">112 / 108</strong> immediately.</span>
      </div>

      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md space-y-6">
          <div className="text-center">
            <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 inline-flex items-center gap-2 mb-4">
              <Mail className="w-6 h-6" />
              <span className="text-sm font-bold">Prana AI</span>
            </div>
            <h1 className="text-3xl font-black text-slate-100 tracking-tight mb-2">
              Choose your role
            </h1>
            <p className="text-slate-400 text-sm mb-1">
              Log in to save your bed locks, emergency records, and triage history.
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Patients sign in with email. ER staff sign in with their duty account.
            </p>
          </div>

          {/* Patient option */}
          <button
            onClick={() => onChooseRole('patient')}
            className="flex items-center gap-3 w-full py-4 px-5 rounded-2xl border border-slate-700 bg-slate-900/60 hover:bg-slate-800 hover:border-emerald-500/50 transition-all text-left group"
          >
            <div className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <Mail className="w-5 h-5" />
            </div>
            <div className="flex-1">
              <div className="font-bold text-slate-100">Patient Portal</div>
              <div className="text-xs text-slate-400 mt-0.5">
                Triage, bed lock, OPD booking, health records
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-emerald-400 group-hover:text-emerald-300 transition-colors" />
          </button>

          {/* Staff option */}
          <button
            onClick={() => onChooseRole('hospital')}
            className="flex items-center gap-3 w-full py-4 px-5 rounded-2xl border border-slate-700 bg-slate-900/60 hover:bg-slate-800 hover:border-rose-500/50 transition-all text-left group"
          >
            <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="flex-1">
              <div className="font-bold text-slate-100">ER / Clinic Staff</div>
              <div className="text-xs text-slate-400 mt-0.5">
                Bed grid, ambulance tracking, clinic desk
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-rose-400 group-hover:text-rose-300 transition-colors" />
          </button>

          <div className="pt-4 border-t border-slate-800">
            <p className="text-[10px] text-slate-500 text-center">
              Prana AI — decision-support demo only, not a medical device. Synthetic data.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}