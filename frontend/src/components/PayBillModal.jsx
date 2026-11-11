import React, { useState } from 'react';
import { X, CreditCard, Banknote, QrCode, CheckCircle2 } from 'lucide-react';
import { API, fetchJSON, authHeaders } from '../api';

export default function PayBillModal({
  isOpen,
  onClose,
  billId,
  amountInr,
  staffToken,
  onSuccess,
  onToast
}) {
  const [method, setMethod] = useState('UPI');
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const handlePay = async () => {
    setLoading(true);
    try {
      const res = await fetchJSON(`${API}/api/clinic/bills/${billId}/pay`, {
        method: 'POST',
        headers: staffToken ? authHeaders(staffToken) : {},
        body: JSON.stringify({ method })
      });
      onToast?.(`₹${amountInr || res.total_inr || 300} collected successfully via ${method}.`, 'ok');
      onSuccess?.(res);
      onClose();
    } catch (err) {
      onToast?.(err.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
      <div className="relative w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 text-slate-100">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="text-center pb-4 border-b border-slate-800">
          <div className="w-12 h-12 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 mx-auto flex items-center justify-center mb-3">
            <CreditCard className="w-6 h-6" />
          </div>
          <h3 className="text-lg font-bold">Collect Payment</h3>
          <p className="text-xs text-slate-400">Invoice #{billId}</p>
          <div className="text-3xl font-extrabold text-slate-100 font-mono mt-2">
            ₹{amountInr || 300}
          </div>
        </div>

        <div className="py-4 space-y-2">
          <label className="text-xs font-semibold text-slate-400 block mb-2">Select Payment Method</label>
          <div className="grid grid-cols-3 gap-2">
            {[
              { id: 'UPI', label: 'UPI / QR', icon: QrCode },
              { id: 'CASH', label: 'Cash', icon: Banknote },
              { id: 'CARD', label: 'Card / POS', icon: CreditCard }
            ].map(item => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setMethod(item.id)}
                  className={`p-3 rounded-xl border flex flex-col items-center gap-1.5 transition-all ${
                    method === item.id
                      ? 'bg-emerald-500/10 border-emerald-500 text-emerald-400 font-semibold'
                      : 'bg-slate-800/60 border-slate-700/60 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span className="text-xs">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-2">
          <button
            onClick={handlePay}
            disabled={loading}
            className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-slate-950 font-bold text-sm transition-colors shadow-md shadow-emerald-500/20"
          >
            {loading ? 'Processing Receipt...' : `Confirm ₹${amountInr || 300} Paid`}
          </button>
        </div>
      </div>
    </div>
  );
}
