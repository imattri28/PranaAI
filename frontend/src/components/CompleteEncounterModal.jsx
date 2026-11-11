import React, { useState } from 'react';
import { X, FileText, CheckCircle2 } from 'lucide-react';
import { API, fetchJSON, authHeaders } from '../api';

export default function CompleteEncounterModal({
  isOpen,
  onClose,
  apptId,
  patientName,
  staffToken,
  onSuccess,
  onToast
}) {
  const [diagnosis, setDiagnosis] = useState('');
  const [notes, setNotes] = useState('');
  const [prescriptions, setPrescriptions] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!diagnosis.trim()) {
      onToast?.('Diagnosis is mandatory to close clinical encounter.', 'err');
      return;
    }

    setLoading(true);
    try {
      const payload = {
        appt_id: apptId,
        diagnosis: diagnosis.trim(),
        notes: notes.trim(),
        prescriptions: prescriptions.split(',').map(s => s.trim()).filter(Boolean),
        follow_up_date: followUpDate || null
      };

      const res = await fetchJSON(`${API}/api/clinic/visits/complete`, {
        method: 'POST',
        headers: authHeaders(staffToken),
        body: JSON.stringify(payload)
      });

      onToast?.(`Encounter completed. Invoice ${res.bill?.bill_id || ''} generated (â‚¹${res.bill?.total_inr || 300}).`, 'ok');
      onSuccess?.(res);
      onClose();
    } catch (err) {
      onToast?.(err.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-in fade-in">
      <div className="relative w-full max-w-lg bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl shadow-2xl p-6 text-[var(--text-main)]">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1 rounded-lg text-[var(--text-muted)] hover:text-white hover:bg-slate-100 dark:bg-slate-800 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-5">
          <div className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
            <FileText className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-lg font-bold">Complete Encounter & Bill</h3>
            <p className="text-xs text-[var(--text-muted)]">Patient: <span className="text-[var(--text-main)] font-semibold">{patientName || apptId}</span></p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1.5">
              Clinical Diagnosis *
            </label>
            <input
              type="text"
              value={diagnosis}
              onChange={(e) => setDiagnosis(e.target.value)}
              placeholder="e.g. Acute Bronchitis / Viral Pharyngitis"
              required
              className="w-full bg-slate-100 dark:bg-slate-800 border border-[var(--border)] rounded-xl px-3.5 py-2.5 text-sm text-[var(--text-main)] placeholder-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1.5">
              Prescriptions (Comma separated)
            </label>
            <input
              type="text"
              value={prescriptions}
              onChange={(e) => setPrescriptions(e.target.value)}
              placeholder="e.g. Paracetamol 650mg TDS, Azithromycin 500mg OD"
              className="w-full bg-slate-100 dark:bg-slate-800 border border-[var(--border)] rounded-xl px-3.5 py-2.5 text-sm text-[var(--text-main)] placeholder-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1.5">
              Clinical Examination Notes
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder="Vitals stable, chest clear, symptomatic therapy advised..."
              className="w-full bg-slate-100 dark:bg-slate-800 border border-[var(--border)] rounded-xl px-3.5 py-2 text-sm text-[var(--text-main)] placeholder-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1.5">
              Follow-up Review Date (Optional)
            </label>
            <input
              type="date"
              value={followUpDate}
              onChange={(e) => setFollowUpDate(e.target.value)}
              className="w-full bg-slate-100 dark:bg-slate-800 border border-[var(--border)] rounded-xl px-3.5 py-2 text-sm text-[var(--text-main)] focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-slate-950 font-bold text-sm transition-colors shadow-md shadow-emerald-500/20"
            >
              {loading ? 'Closing Encounter & Invoicing...' : 'Sign & Generate Bill'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

