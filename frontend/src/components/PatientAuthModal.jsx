import React, { useState } from 'react';
import { X, Mail, Lock, User, ArrowRight, Phone, Calendar } from 'lucide-react';
import { API, fetchJSON } from '../api';

// ponytail: password login by email/phone, no OTP/reset yet — add when SMS/SMTP creds exist.
export default function PatientAuthModal({ isOpen, onClose, onLoginSuccess }) {
  const [mode, setMode] = useState('login');
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [age, setAge] = useState('');
  const [gender, setGender] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === 'login' ? '/api/patient/login' : '/api/patient/signup';
      const body = mode === 'login'
        ? { identifier: identifier.trim(), password }
        : { email: email.trim(), password, name: name.trim(), phone: phone.trim(), age: Number(age), gender };
      const res = await fetchJSON(`${API}${endpoint}`, { method: 'POST', body: JSON.stringify(body) });
      localStorage.setItem('prana_patient_token', res.token);
      localStorage.setItem('prana_patient', JSON.stringify({ patient_id: res.patient_id, email: res.email, name: res.name, phone: res.phone, age: res.age, gender: res.gender }));
      onLoginSuccess?.('patient', res.token, res);
      onClose();
    } catch (err) {
      setError(err.message || 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;
  const input = "w-full rounded-xl border border-[var(--border)] bg-white py-2.5 pl-9 pr-4 text-sm text-slate-900 placeholder:text-[var(--text-muted)] focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20 dark:bg-slate-900 dark:text-[var(--text-main)]";
  const label = "mb-1.5 block text-xs font-semibold text-[var(--text-muted)]";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Patient sign in">
      <div className="relative w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-6 shadow-2xl">
        <button onClick={onClose} className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:hover:bg-slate-100 dark:bg-slate-800 dark:hover:text-white" aria-label="Close">
          <X className="h-5 w-5" />
        </button>

        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-100 dark:bg-teal-950/40 dark:text-teal-300 dark:ring-teal-900">
            <User className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-[var(--text-main)]">{mode === 'login' ? 'Patient sign in' : 'Create patient account'}</h3>
            <p className="text-xs text-[var(--text-muted)]">Use email or mobile number to access your account.</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'login' ? (
            <div>
              <label className={label}>Email or mobile number (+91)</label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                <input type="text" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required className={input} placeholder="you@example.com or 9876543210" />
              </div>
            </div>
          ) : (
            <>
              <div>
                <label className={label}>Full name</label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input type="text" value={name} onChange={(e) => setName(e.target.value)} required className={input} placeholder="Full name" />
                </div>
              </div>
              <div>
                <label className={label}>Email address</label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className={input} placeholder="you@example.com" />
                </div>
              </div>
              <div>
                <label className={label}>Mobile number (India)</label>
                <div className="relative">
                  <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required pattern="[0-9]{10}" className={input} placeholder="10-digit mobile number" />
                </div>
                <p className="mt-1 text-[11px] text-[var(--text-faint)]">+91 (India) — 10 digits.</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={label}>Age</label>
                  <div className="relative">
                    <Calendar className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input type="number" min="0" max="120" value={age} onChange={(e) => setAge(e.target.value)} required className={input} placeholder="Age" />
                  </div>
                </div>
                <div>
                  <label className={label}>Gender</label>
                  <select value={gender} onChange={(e) => setGender(e.target.value)} required className="w-full rounded-xl border border-[var(--border)] bg-white py-2.5 px-3 text-sm text-slate-900 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20 dark:bg-slate-900 dark:text-[var(--text-main)]">
                    <option value="">Select</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>
            </>
          )}

          <div>
            <label className={label}>Password</label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} className={input} placeholder="Password" />
            </div>
            {mode === 'signup' && <p className="mt-1 text-[11px] text-[var(--text-faint)]">Minimum 6 characters.</p>}
          </div>

          {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200">{error}</div>}

          <button type="submit" disabled={loading} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
            {loading ? 'Please wait...' : mode === 'login' ? 'Sign in' : 'Create account'}
            {!loading && <ArrowRight className="h-4 w-4" />}
          </button>

          <div className="flex items-center justify-between gap-3 text-xs">
            <button type="button" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(null); }} className="font-medium text-teal-700 hover:text-teal-800 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded dark:text-teal-300">
              {mode === 'login' ? 'Need an account? Sign up' : 'Have an account? Sign in'}
            </button>
            <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded dark:hover:text-[var(--text-main)]">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  );
}

