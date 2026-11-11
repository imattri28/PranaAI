import React, { useState } from 'react';
import { Search, FileText, CheckCircle, Clock, CreditCard, AlertCircle, Phone, Calendar, ArrowRight } from 'lucide-react';
import { API, fetchJSON } from '../api';

export default function PatientRecords({ onToast, onOpenPay }) {
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const handleSearch = async (e) => {
    e?.preventDefault();
    const cleanPhone = phone.trim();
    if (!cleanPhone || cleanPhone.length < 10) {
      onToast?.('Please enter a valid 10-digit mobile number.', 'err');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await fetchJSON(`${API}/api/clinic/records/${encodeURIComponent(cleanPhone)}`);
      setData(res);
      if (res.appointments?.length === 0 && res.bills?.length === 0) {
        onToast?.('No prior records found for this phone number.', 'info');
      } else {
        onToast?.(`Found ${res.appointments?.length || 0} appointments and ${res.bills?.length || 0} bills.`, 'ok');
      }
    } catch (err) {
      setError(err.message || 'Could not fetch records.');
      onToast?.(err.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-emerald-950 via-slate-900 to-slate-950 border border-emerald-500/20 rounded-2xl p-6 text-white shadow-xl relative overflow-hidden">
        <div className="absolute top-0 right-0 w-80 h-80 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 max-w-2xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-semibold mb-3">
            <FileText className="w-3.5 h-3.5" />
            Digital Health Locker
          </div>
          <h2 className="text-2xl font-bold tracking-tight mb-2">Patient Records & Bill Statements</h2>
          <p className="text-[var(--text-muted)] text-sm leading-relaxed mb-6">
            Access past OPD tokens, encounter summaries, prescriptions, and verified GST medical invoices across all connected district clinics and tertiary centers.
          </p>

          <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-3 max-w-lg">
            <div className="relative flex-1">
              <Phone className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Enter 10-digit mobile number"
                className="w-full bg-slate-900/90 border border-[var(--border)]/80 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 transition-all"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-slate-950 font-semibold text-sm transition-all shadow-md shadow-emerald-500/20"
            >
              <Search className="w-4 h-4" />
              {loading ? 'Searching...' : 'Find Records'}
            </button>
          </form>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-sm flex items-center gap-3">
          <AlertCircle className="w-5 h-5 flex-shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* Results Section */}
      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Appointments History */}
          <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border)]">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-emerald-400" />
                <h3 className="font-semibold text-[var(--text-main)]">Appointments History</h3>
              </div>
              <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 dark:bg-slate-800 text-[var(--text-muted)]">
                {data.appointments?.length || 0} visits
              </span>
            </div>

            {(!data.appointments || data.appointments.length === 0) ? (
              <p className="text-xs text-[var(--text-muted)] py-6 text-center">No appointment consultations logged yet.</p>
            ) : (
              <div className="space-y-3">
                {data.appointments.map((apt) => (
                  <div
                    key={apt.appt_id}
                    className="p-4 rounded-xl bg-slate-800/40 border border-[var(--border)]/50 hover:border-slate-600 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3 mb-2">
                      <div>
                        <div className="font-semibold text-[var(--text-main)] text-sm">
                          {apt.department}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] font-mono mt-0.5">
                          Token #{apt.token_number} â€¢ {apt.hospital_name || apt.hospital_id}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold uppercase tracking-wider ${
                          apt.status === 'COMPLETED'
                            ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                            : apt.status === 'CHECKED_IN'
                            ? 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                            : 'bg-slate-700/50 text-[var(--text-muted)]'
                        }`}
                      >
                        {apt.status}
                      </span>
                    </div>

                    <div className="flex items-center gap-4 text-xs text-[var(--text-muted)] mt-3 pt-2.5 border-t border-[var(--border)]/40">
                      <div className="flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        <span>{apt.date} â€¢ {apt.slot}</span>
                      </div>
                      <div className="text-[var(--text-muted)] font-mono text-[11px]">
                        ID: {apt.appt_id}
                      </div>
                    </div>

                    {apt.diagnosis && (
                      <div className="mt-3 p-2.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border)] text-xs">
                        <div className="text-[var(--text-muted)] font-medium">Diagnosis: <span className="text-[var(--text-main)]">{apt.diagnosis}</span></div>
                        {apt.prescriptions && apt.prescriptions.length > 0 && (
                          <div className="text-[var(--text-muted)] font-medium mt-1">
                            Rx: <span className="text-emerald-300">{apt.prescriptions.join(', ')}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Bills & Invoices */}
          <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border)]">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-emerald-400" />
                <h3 className="font-semibold text-[var(--text-main)]">Billing & GST Receipts</h3>
              </div>
              <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 dark:bg-slate-800 text-[var(--text-muted)]">
                {data.bills?.length || 0} invoices
              </span>
            </div>

            {(!data.bills || data.bills.length === 0) ? (
              <p className="text-xs text-[var(--text-muted)] py-6 text-center">No bills generated for this account.</p>
            ) : (
              <div className="space-y-3">
                {data.bills.map((bill) => (
                  <div
                    key={bill.bill_id}
                    className="p-4 rounded-xl bg-slate-800/40 border border-[var(--border)]/50 hover:border-slate-600 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3 mb-2">
                      <div>
                        <div className="font-semibold text-[var(--text-main)] text-sm flex items-center gap-2">
                          <span>Invoice {bill.bill_id}</span>
                          <span className="text-xs font-mono text-[var(--text-muted)] font-normal">
                            (Ref: {bill.appt_id})
                          </span>
                        </div>
                        <div className="text-xs text-[var(--text-muted)] mt-0.5">
                          Issued: {new Date(bill.created_at || Date.now()).toLocaleDateString('en-IN', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric'
                          })}
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="text-base font-bold text-[var(--text-main)]">
                          â‚¹{bill.total_inr}
                        </div>
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                            bill.status === 'PAID'
                              ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                              : 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
                          }`}
                        >
                          {bill.status}
                        </span>
                      </div>
                    </div>

                    {/* Itemized Line Items */}
                    {bill.items && bill.items.length > 0 && (
                      <div className="mt-3 pt-2.5 border-t border-[var(--border)]/40 space-y-1">
                        {bill.items.map((item, idx) => (
                          <div key={idx} className="flex justify-between text-xs text-[var(--text-muted)]">
                            <span className="text-[var(--text-muted)]">{item.name || item.desc}</span>
                            <span className="font-mono">â‚¹{item.price_inr || item.amount}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Paid metadata / Pay Action */}
                    <div className="mt-3 pt-2.5 border-t border-[var(--border)]/40 flex items-center justify-between">
                      {bill.status === 'PAID' ? (
                        <div className="flex items-center gap-1.5 text-xs text-emerald-400 font-medium">
                          <CheckCircle className="w-3.5 h-3.5" />
                          <span>Paid via {bill.payment_method || 'CASH / UPI'}</span>
                        </div>
                      ) : (
                        <button
                          onClick={() => onOpenPay?.(bill.bill_id, bill.total_inr)}
                          className="w-full inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-semibold text-xs transition-colors"
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                          Collect / Pay â‚¹{bill.total_inr}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}


