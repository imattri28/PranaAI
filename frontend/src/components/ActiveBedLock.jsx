import React, { useEffect, useState } from 'react';
import { ShieldAlert, Clock, PhoneCall, XCircle, CheckCircle, Navigation } from 'lucide-react';
import { API, fetchJSON } from '../api';

export default function ActiveBedLock({ lock, onRelease, onExpired, onToast }) {
  const [timeLeft, setTimeLeft] = useState('15:00');
  const [releasing, setReleasing] = useState(false);

  useEffect(() => {
    if (!lock?.expires_at) return;
    const tick = () => {
      const diff = new Date(lock.expires_at).getTime() - Date.now();
      if (diff <= 0) {
        setTimeLeft('00:00');
        onExpired?.();
        return;
      }
      const m = String(Math.floor(diff / 60000)).padStart(2, '0');
      const s = String(Math.floor((diff % 60000) / 1000)).padStart(2, '0');
      setTimeLeft(`${m}:${s}`);
    };
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [lock?.expires_at]);

  if (!lock) return null;

  const handleRelease = async () => {
    setReleasing(true);
    try {
      if (lock.lock_id) {
        await fetchJSON(`${API}/api/locks/${lock.lock_id}/release`, {
          method: 'POST'
        }).catch(() => {});
      }
      onRelease?.();
    } catch {
      onRelease?.();
    } finally {
      setReleasing(false);
    }
  };

  return (
    <div
      id="dispatchSection"
      className="p-5 sm:p-6 rounded-2xl bg-gradient-to-r from-rose-950 via-slate-900 to-rose-950 border-2 border-rose-500/80 shadow-2xl relative overflow-hidden text-slate-100 animate-in fade-in slide-in-from-top-4"
    >
      <div className="absolute top-0 right-0 w-72 h-72 bg-rose-500/10 rounded-full blur-3xl pointer-events-none" />

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 relative z-10">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-300 text-xs font-bold uppercase tracking-wider">
            <span className="w-2 h-2 rounded-full bg-rose-400 animate-ping" />
            <span>Guaranteed Emergency Bed Reservation Active</span>
          </div>

          <h3 className="text-xl sm:text-2xl font-black text-white font-['Plus_Jakarta_Sans']">
            Bed Held at: <span className="text-emerald-400">{lock.hospital_name || lock.hospital_id}</span>
          </h3>

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300 font-mono">
            <span className="px-2.5 py-1 rounded-lg bg-slate-800/80 border border-slate-700">
              Hold ID: <strong className="text-rose-400">{lock.lock_id}</strong>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-slate-800/80 border border-slate-700">
              Patient: <strong className="text-slate-100">{lock.patient_name || 'Emergency Intake'}</strong>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-slate-800/80 border border-slate-700 flex items-center gap-1">
              <Navigation className="w-3.5 h-3.5 text-emerald-400" />
              ETA: <strong className="text-emerald-400">{lock.travel_time_min || 18} mins</strong>
            </span>
          </div>

          <p className="text-xs text-slate-400 max-w-xl leading-relaxed">
            Emergency department notified via live telemetry channel. Head immediately to the casualty ward.
            Only one active bed hold is permitted per patient.
          </p>
        </div>

        {/* Countdown & Call Action */}
        <div className="flex items-center gap-4 sm:gap-6 self-start md:self-center">
          <div className="text-right">
            <div className="text-3xl sm:text-4xl font-black text-rose-400 font-mono tracking-tight leading-none animate-pulse">
              {timeLeft}
            </div>
            <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block mt-1">
              Hold Remaining
            </span>
          </div>

          <div className="flex flex-col gap-2">
            <a
              href="tel:108"
              className="py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-extrabold text-xs flex items-center justify-center gap-2 shadow-lg shadow-rose-600/30 active:scale-95 transition-all"
            >
              <PhoneCall className="w-4 h-4" />
              <span>Call 108 Dispatch</span>
            </a>

            <button
              type="button"
              onClick={handleRelease}
              disabled={releasing}
              className="py-1.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-rose-300 text-[11px] font-medium border border-slate-700 transition-colors flex items-center justify-center gap-1.5"
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>{releasing ? 'Releasing...' : 'Release Bed'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
