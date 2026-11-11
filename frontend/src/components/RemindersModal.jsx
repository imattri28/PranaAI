import React, { useState, useEffect } from 'react';
import { X, Bell, MessageSquare, CheckCircle2, RefreshCw } from 'lucide-react';
import { API, fetchJSON, authHeaders } from '../api';

export default function RemindersModal({
  isOpen,
  onClose,
  staffToken,
  onToast
}) {
  const [reminders, setReminders] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      loadReminders();
    }
  }, [isOpen]);

  const loadReminders = async () => {
    setLoading(true);
    try {
      const res = await fetchJSON(`${API}/api/clinic/reminders`, {
        headers: staffToken ? authHeaders(staffToken) : {}
      });
      setReminders(Array.isArray(res) ? res : []);
    } catch (err) {
      onToast?.(err.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
      <div className="relative w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 text-slate-100 max-h-[85vh] flex flex-col">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-4">
          <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
            <Bell className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-lg font-bold">Automated SMS Reminders</h3>
            <p className="text-xs text-slate-400">Scheduled for dispatch to tomorrow's outpatients</p>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto space-y-3 pr-1">
          {loading ? (
            <div className="p-8 text-center text-slate-400 flex flex-col items-center gap-2">
              <RefreshCw className="w-5 h-5 animate-spin text-amber-400" />
              <span className="text-xs">Loading pending reminders...</span>
            </div>
          ) : reminders.length === 0 ? (
            <div className="p-8 text-center text-slate-400 text-xs">
              No upcoming appointments requiring reminder messages.
            </div>
          ) : (
            reminders.map((r, idx) => (
              <div
                key={idx}
                className="p-3.5 rounded-xl bg-slate-800/50 border border-slate-700/60 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between text-slate-300">
                  <span className="font-semibold text-slate-100">{r.patient_name} ({r.phone})</span>
                  <span className="text-[11px] font-mono text-emerald-400">{r.slot || '10:00 AM'}</span>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/70 border border-slate-800 text-slate-300 font-mono text-[11px] leading-relaxed">
                  {r.sms_text}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="pt-4 border-t border-slate-800 mt-4 flex items-center justify-between">
          <span className="text-xs text-slate-400">
            {reminders.length} reminder{reminders.length === 1 ? '' : 's'} queued
          </span>
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
