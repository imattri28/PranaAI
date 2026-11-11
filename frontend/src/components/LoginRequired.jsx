import React from 'react';
import { Mail, ShieldAlert, ArrowRight } from 'lucide-react';

export default function LoginRequired({ role }) {
  const isPatient = role === 'patient';
  return (
    <div className="flex flex-col items-center justify-center h-full text-slate-400 space-y-4">
        <div className={`p-3 rounded-xl ${isPatient ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'}`}>
          <Mail className="w-6 h-6" />
        </div>
      <div className="text-center">
        <h3 className="font-bold text-slate-100">Sign in to continue</h3>
        <p className="text-sm text-slate-400 mt-0.5">
          {isPatient
            ? 'Patient sign-in is required to access triage, bed locks, OPD bookings and your health records.'
            : 'ER staff sign-in is required to access the bed grid, ambulance tracking and clinic desk.'}
        </p>
      </div>
      <div className="text-[10px] text-slate-500">
        Use the menu (☰) or the role switcher in the header to sign in as {isPatient ? 'a patient (email)' : 'ER staff'}.
      </div>
    </div>
  );
}