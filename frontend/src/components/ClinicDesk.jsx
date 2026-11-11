import React, { useState, useEffect } from 'react';
import {
  Calendar, CheckCircle, Clock, FileText, UserCheck, CreditCard,
  Bell, AlertCircle, RefreshCw, ChevronRight, Stethoscope, ShieldAlert
} from 'lucide-react';
import { API, fetchJSON, authHeaders } from '../api';

export default function ClinicDesk({
  staffToken,
  staffHid,
  onOpenLogin,
  onOpenPay,
  onOpenComplete,
  onOpenReminders,
  onToast
}) {
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState({ booked: 0, checkedIn: 0, completed: 0 });

  const loadAppointments = async (date) => {
    setLoading(true);
    try {
      const targetDate = date || selectedDate;
      const res = await fetchJSON(`${API}/api/clinic/appointments?date=${encodeURIComponent(targetDate)}`, {
        headers: staffToken ? authHeaders(staffToken) : {}
      });
      const list = Array.isArray(res) ? res : [];
      setAppointments(list);

      // compute stats
      const booked = list.filter(a => a.status === 'BOOKED').length;
      const checkedIn = list.filter(a => a.status === 'CHECKED_IN').length;
      const completed = list.filter(a => a.status === 'COMPLETED').length;
      setStats({ booked, checkedIn, completed });
    } catch (err) {
      onToast?.(err.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAppointments(selectedDate);
  }, [selectedDate, staffToken]);

  const handleCheckIn = async (apptId) => {
    if (!staffToken) {
      onToast?.('Staff credentials required.', 'err');
      onOpenLogin?.();
      return;
    }
    try {
      await fetchJSON(`${API}/api/clinic/appointments/checkin`, {
        method: 'POST',
        headers: authHeaders(staffToken),
        body: JSON.stringify({ appt_id: apptId })
      });
      onToast?.(`Patient checked in successfully.`, 'ok');
      loadAppointments(selectedDate);
    } catch (err) {
      onToast?.(err.message, 'err');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner and Actions */}
      <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-5 shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
            <Stethoscope className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-[var(--text-main)]">Outpatient Clinic Reception Desk</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Day-sheet queue management, token verification, clinical encounters, and POS billing.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-800 border border-[var(--border)] px-3 py-1.5 rounded-xl">
            <Calendar className="w-4 h-4 text-[var(--text-muted)]" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="bg-transparent text-sm text-[var(--text-main)] focus:outline-none"
            />
          </div>

          <button
            onClick={() => onOpenReminders?.()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[var(--text-main)] text-sm font-medium border border-[var(--border)] transition-colors"
          >
            <Bell className="w-4 h-4 text-amber-400" />
            SMS Reminders
          </button>

          {!staffToken ? (
            <button
              onClick={onOpenLogin}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-sm font-semibold shadow-md shadow-emerald-500/20 transition-colors"
            >
              <ShieldAlert className="w-4 h-4" />
              Staff Login
            </button>
          ) : (
            <button
              onClick={() => loadAppointments(selectedDate)}
              className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[var(--text-muted)] hover:text-[var(--text-main)] transition-colors"
              title="Refresh day-sheet"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {/* Triage / Queue Count Stats */}
      <div className="grid grid-cols-3 gap-4">
        <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border)]">
          <div className="text-xs text-[var(--text-muted)] font-medium">Booked / Waiting</div>
          <div className="text-2xl font-bold text-[var(--text-main)] mt-1 font-mono">{stats.booked}</div>
        </div>
        <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border)]">
          <div className="text-xs text-amber-400 font-medium">Checked In (In OPD Waiting)</div>
          <div className="text-2xl font-bold text-amber-400 mt-1 font-mono">{stats.checkedIn}</div>
        </div>
        <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border)]">
          <div className="text-xs text-emerald-400 font-medium">Completed Encounters</div>
          <div className="text-2xl font-bold text-emerald-400 mt-1 font-mono">{stats.completed}</div>
        </div>
      </div>

      {/* Appointment Day-Sheet Table */}
      <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl overflow-hidden shadow-sm">
        <div className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between">
          <h3 className="font-semibold text-[var(--text-main)] text-sm">
            Day Schedule for {new Date(selectedDate).toLocaleDateString('en-IN', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
          </h3>
          <span className="text-xs text-[var(--text-muted)] font-mono">
            {appointments.length} Total Patients
          </span>
        </div>

        {appointments.length === 0 ? (
          <div className="p-12 text-center text-[var(--text-muted)] text-sm">
            No appointments scheduled for this date.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {appointments.map((appt) => (
              <div
                key={appt.appt_id}
                className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-800/30 transition-colors"
              >
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 border border-[var(--border)] flex flex-col items-center justify-center flex-shrink-0">
                    <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] leading-none">Token</span>
                    <span className="text-base font-bold text-emerald-400 font-mono mt-0.5 leading-none">
                      #{appt.token_number}
                    </span>
                  </div>

                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[var(--text-main)] text-sm sm:text-base">
                        {appt.patient_name}
                      </span>
                      <span className="text-xs text-[var(--text-muted)] font-mono">({appt.phone})</span>
                    </div>

                    <div className="text-xs text-[var(--text-muted)] mt-1 flex flex-wrap items-center gap-3">
                      <span className="text-[var(--text-muted)] font-medium">{appt.department}</span>
                      <span>â€¢</span>
                      <span>Slot: {appt.slot}</span>
                      <span>â€¢</span>
                      <span className="font-mono text-slate-500">ID: {appt.appt_id}</span>
                    </div>

                    {appt.diagnosis && (
                      <div className="text-xs text-emerald-300 mt-2 bg-emerald-950/30 border border-emerald-800/40 px-2.5 py-1 rounded-lg">
                        Dx: {appt.diagnosis} | Rx: {appt.prescriptions?.join(', ') || 'None'}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 self-end md:self-center">
                  <span
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold uppercase tracking-wider ${
                      appt.status === 'COMPLETED'
                        ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                        : appt.status === 'CHECKED_IN'
                        ? 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                        : 'bg-slate-100 dark:bg-slate-800 text-[var(--text-muted)] border border-[var(--border)]'
                    }`}
                  >
                    {appt.status}
                  </span>

                  {appt.status === 'BOOKED' && (
                    <button
                      onClick={() => handleCheckIn(appt.appt_id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 text-xs font-medium transition-colors"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      Check In
                    </button>
                  )}

                  {appt.status === 'CHECKED_IN' && (
                    <button
                      onClick={() => onOpenComplete?.(appt.appt_id, appt.patient_name)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-xs font-bold transition-colors"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Complete & Bill
                    </button>
                  )}

                  {appt.bill_id && (
                    <button
                      onClick={() => onOpenPay?.(appt.bill_id, appt.fee_inr || 300)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[var(--text-main)] text-xs font-medium border border-[var(--border)] transition-colors"
                    >
                      <CreditCard className="w-3.5 h-3.5 text-emerald-400" />
                      Collect Bill
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}


