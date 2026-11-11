import React, { useState, useEffect } from 'react';
import { X, ShieldAlert, Lock, User, Building2 } from 'lucide-react';
import { API, fetchJSON } from '../api';

export default function StaffLoginModal({ isOpen, onClose, onLoginSuccess, onToast }) {
  const [username, setUsername] = useState('staff');
  const [password, setPassword] = useState('prana123');
  const [hospitalId, setHospitalId] = useState('H-KATRA-NSH');
  const [hospitals, setHospitals] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    fetchJSON(`${API}/api/hospitals`)
      .then((list) => {
        const ids = list.map((h) => h.hospital_id);
        setHospitals(list);
        if (ids.length && !ids.includes(hospitalId)) setHospitalId(ids[0]);
      })
      .catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetchJSON(`${API}/api/auth/login`, {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim(),
          password: password.trim(),
          hospital_id: hospitalId
        })
      });
      onLoginSuccess?.(res.token, hospitalId, { username: res.username, display_name: res.display_name });
      onToast?.(`Signed in successfully as ${username}.`, 'ok');
      onClose();
    } catch (err) {
      onToast?.(err.message || 'Authentication failed.', 'err');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
      <div className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 text-slate-100">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-5">
          <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-lg font-bold">Hospital Staff Duty Login</h3>
            <p className="text-xs text-slate-400">Authenticated access for ICU locks & clinical notes</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Duty Facility
            </label>
            <div className="relative">
              <Building2 className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <select
                value={hospitalId}
                onChange={(e) => setHospitalId(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-9 pr-4 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-rose-500"
              >
                {hospitals.length ? (
                  hospitals.map((h) => (
                    <option key={h.hospital_id} value={h.hospital_id}>
                      {h.name} ({h.type})
                    </option>
                  ))
                ) : (
                  <option value="H-KATRA-NSH">Narayana Superspeciality Hospital, Katra</option>
                )}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Username
            </label>
            <div className="relative">
              <User className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-9 pr-4 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-rose-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-9 pr-4 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-rose-500"
              />
            </div>
            <p className="text-[11px] text-slate-400 mt-1">Default demo: dr_bhat / prana2025</p>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-rose-500 hover:bg-rose-600 disabled:opacity-50 text-white font-semibold text-sm transition-colors shadow-md shadow-rose-500/20"
            >
              {loading ? 'Authenticating...' : 'Sign In to Clinical Duty'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
