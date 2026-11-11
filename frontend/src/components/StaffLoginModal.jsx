import React, { useState, useEffect } from 'react';
import { X, Shield, Lock, User, Building2, ArrowRight } from 'lucide-react';
import { API, fetchJSON } from '../api';

export default function StaffLoginModal({ isOpen, onClose, onLoginSuccess, onToast }) {
  const [username, setUsername] = useState('staff');
  const [password, setPassword] = useState('prana123');
  const [hospitalId, setHospitalId] = useState('H-KATRA-NSH');
  const [hospitals, setHospitals] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    fetchJSON(`${API}/api/hospitals`)
      .then((list) => {
        const ids = list.map((h) => h.hospital_id);
        setHospitals(list || []);
        if (ids.length && !ids.includes(hospitalId)) setHospitalId(ids[0]);
      })
      .catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetchJSON(`${API}/api/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password: password.trim(), hospital_id: hospitalId })
      });
      onLoginSuccess?.(res.token, hospitalId, { username: res.username, display_name: res.display_name });
      onClose();
    } catch (err) {
      const msg = err.message || 'Authentication failed.';
      setError(msg);
      onToast?.(msg, 'err');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Staff sign in">
      <div className="relative w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-6 shadow-2xl">
        <button onClick={onClose} className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:hover:bg-slate-100 dark:bg-slate-800 dark:hover:text-white" aria-label="Close">
          <X className="h-5 w-5" />
        </button>

        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-700 ring-1 ring-slate-200 dark:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-[var(--text-main)]">ER / clinic staff sign in</h3>
            <p className="text-xs text-[var(--text-muted)]">Access bed grid, clinic desk, and coordination tools.</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[var(--text-muted)]">Duty facility</label>
            <div className="relative">
              <Building2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
              <select value={hospitalId} onChange={(e) => setHospitalId(e.target.value)} className="w-full rounded-xl border border-[var(--border)] bg-white py-2.5 pl-9 pr-4 text-sm text-slate-900 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20 dark:bg-slate-900 dark:text-[var(--text-main)]">
                {hospitals.length ? hospitals.map((h) => <option key={h.hospital_id} value={h.hospital_id}>{h.name} ({h.type})</option>) : <option value="H-KATRA-NSH">Narayana Superspeciality Hospital, Katra</option>}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[var(--text-muted)]">Username</label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
              <input type="text" value={username} onChange={(e) => setUsername(e.target.value)} required className="w-full rounded-xl border border-[var(--border)] bg-white py-2.5 pl-9 pr-4 text-sm text-slate-900 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20 dark:bg-slate-900 dark:text-[var(--text-main)]" />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[var(--text-muted)]">Password</label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="w-full rounded-xl border border-[var(--border)] bg-white py-2.5 pl-9 pr-4 text-sm text-slate-900 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20 dark:bg-slate-900 dark:text-[var(--text-main)]" />
            </div>
          </div>

          {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200">{error}</div>}

          <button type="submit" disabled={loading} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-slate-100 dark:bg-slate-800 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white">
            {loading ? 'Signing in...' : 'Sign in to staff workspace'}
            {!loading && <ArrowRight className="h-4 w-4" />}
          </button>
          <p className="text-center text-[11px] text-[var(--text-faint)]">Use your assigned staff credentials to access clinical operations.</p>
        </form>
      </div>
    </div>
  );
}

