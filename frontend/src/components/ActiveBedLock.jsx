import React, { useEffect, useState } from 'react';
import { Clock, PhoneCall, XCircle, Navigation, ShieldAlert } from 'lucide-react';
import { API, fetchJSON, authHeaders } from '../api';

export default function ActiveBedLock({ lock, onRelease, onExpired }) {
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
  }, [lock?.expires_at, onExpired]);

  if (!lock) return null;

  const handleRelease = async () => {
    setReleasing(true);
    try {
      if (lock.lock_id) {
        await fetchJSON(`${API}/api/locks/${lock.lock_id}/release`, {
          method: 'POST',
          headers: { ...authHeaders(localStorage.getItem('prana_patient_token')), ...(lock.release_token ? { 'X-Lock-Release-Token': lock.release_token } : {}) },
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
    <div id="dispatchSection" className="relative overflow-hidden rounded-2xl border-2 border-rose-300 bg-gradient-to-r from-rose-50 via-white to-amber-50 p-5 shadow-md sm:p-6 dark:border-rose-700/60 dark:from-rose-950/60 dark:via-slate-900 dark:to-slate-900">
      <div className="pointer-events-none absolute -right-10 -top-10 h-48 w-48 rounded-full bg-rose-200/40 blur-3xl dark:bg-rose-700/20" />
      <div className="relative z-10 flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-rose-200 bg-rose-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
            <span className="h-2 w-2 rounded-full bg-rose-600 motion-safe:animate-pulse" aria-hidden="true" />
            Emergency bed hold active
          </div>
          <h3 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-[var(--text-main)] sm:text-2xl">
            Bed held at: <span className="text-teal-700 dark:text-teal-300">{lock.hospital_name || lock.hospital_id}</span>
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-slate-700 dark:border-slate-700 dark:bg-slate-100 dark:bg-slate-800 dark:text-[var(--text-main)]">Hold ID: <strong className="text-rose-700 dark:text-rose-300">{lock.lock_id}</strong></span>
            <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-slate-700 dark:border-slate-700 dark:bg-slate-100 dark:bg-slate-800 dark:text-[var(--text-main)]">Patient: <strong>{lock.patient_name || 'Emergency intake'}</strong></span>
            <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-slate-700 dark:border-slate-700 dark:bg-slate-100 dark:bg-slate-800 dark:text-[var(--text-main)]"><Navigation className="h-3.5 w-3.5 text-teal-700 dark:text-teal-300" /> ETA: <strong>{lock.travel_time_min || 18} min</strong></span>
          </div>
          <p className="max-w-xl text-xs leading-relaxed text-slate-700 dark:text-[var(--text-muted)]"><ShieldAlert className="mr-1 inline h-3.5 w-3.5 text-rose-600" aria-hidden="true" />Receiving facility notified through the existing coordination channel. Proceed as directed by emergency services. Only one active hold is permitted per patient.</p>
        </div>

        <div className="flex items-center gap-4 self-start md:self-center">
          <div className="text-right">
            <div className="font-mono text-3xl font-black leading-none tracking-tight text-rose-700 dark:text-rose-300 sm:text-4xl" aria-live="polite">{timeLeft}</div>
            <span className="mt-1 block text-[10px] font-bold uppercase tracking-widest text-slate-600 dark:text-[var(--text-muted)]">Hold remaining</span>
          </div>
          <div className="flex flex-col gap-2">
            <a href="tel:108" className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500">
              <PhoneCall className="h-4 w-4" /> Call 108
            </a>
            <button type="button" onClick={handleRelease} disabled={releasing} className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:border-slate-700 dark:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-200 dark:hover:bg-slate-700">
              <XCircle className="h-3.5 w-3.5" /> {releasing ? 'Releasing...' : 'Release hold'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

