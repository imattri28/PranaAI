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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-in fade-in">
      <div className="relative w-full max-w-lg bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl shadow-2xl p-6 text-[var(--text-main)] max-h-[85vh] flex flex-col">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1 rounded-lg text-[var(--text-muted)] hover:text-white hover:bg-slate-100 dark:bg-slate-800 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-4">
          <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
            <Bell className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-lg font-bold">Automated SMS Reminders</h3>
            <p className="text-xs text-[var(--text-muted)]">Scheduled for dispatch to tomorrow's outpatients</p>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto space-y-3 pr-1">
          {loading ? (
            <div className="p-8 text-center text-[var(--text-muted)] flex flex-col items-center gap-2">
              <RefreshCw className="w-5 h-5 animate-spin text-amber-400" />
              <span className="text-xs">Loading pending reminders...</span>
            </div>
          ) : reminders.length === 0 ? (
            <div className="p-8 text-center text-[var(--text-muted)] text-xs">
              No upcoming appointments requiring reminder messages.
            </div>
          ) : (
            reminders.map((r, idx) => (
              <div
                key={idx}
                className="p-3.5 rounded-xl bg-slate-800/50 border border-[var(--border)]/60 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between text-[var(--text-muted)]">
                  <span className="font-semibold text-[var(--text-main)]">{r.patient_name} ({r.phone})</span>
                  <span className="text-[11px] font-mono text-emerald-400">{r.slot || '10:00 AM'}</span>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/70 border border-[var(--border)] text-[var(--text-muted)] font-mono text-[11px] leading-relaxed">
                  {r.sms_text}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="pt-4 border-t border-[var(--border)] mt-4 flex items-center justify-between">
          <span className="text-xs text-[var(--text-muted)]">
            {reminders.length} reminder{reminders.length === 1 ? '' : 's'} queued
          </span>
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[var(--text-main)] text-xs font-semibold border border-[var(--border)] transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

