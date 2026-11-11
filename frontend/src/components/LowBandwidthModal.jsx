import React, { useState } from 'react';
import { X, Radio, Copy, Check, ShieldAlert } from 'lucide-react';

export default function LowBandwidthModal({
  isOpen,
  onClose,
  triageData,
  onToast
}) {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  // Build GSM 160-character compressed payload
  const lat = triageData?.latitude?.toFixed(4) || '34.0836';
  const lon = triageData?.longitude?.toFixed(4) || '74.7973';
  const esi = triageData?.esi_level || 'ESI-1';
  const spo2 = triageData?.spo2 || '94';
  const hr = triageData?.heart_rate || '88';
  const syms = triageData?.symptoms?.slice(0, 2)?.join(',') || 'CHEST_PAIN';

  const payload = `PRANA!EMERG!LOC:${lat},${lon}!${esi}!SPO2:${spo2}!HR:${hr}!SYM:${syms}!TS:${Math.floor(Date.now() / 1000)}`;
  const charCount = payload.length;

  const handleCopy = () => {
    navigator.clipboard.writeText(payload);
    setCopied(true);
    onToast?.('Emergency SMS packet copied to clipboard.', 'ok');
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-in fade-in">
      <div className="relative w-full max-w-md bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl shadow-2xl p-6 text-[var(--text-main)]">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1 rounded-lg text-[var(--text-muted)] hover:text-white hover:bg-slate-100 dark:bg-slate-800 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-4">
          <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
            <Radio className="w-6 h-6 animate-pulse" />
          </div>
          <div>
            <h3 className="text-lg font-bold">2G / Offline Emergency SMS</h3>
            <p className="text-xs text-[var(--text-muted)]">Zero-bandwidth GSM fallback packet</p>
          </div>
        </div>

        <p className="text-xs text-[var(--text-muted)] leading-relaxed mb-4">
          When mobile 4G/5G data fails across mountain passes, this compressed packet transmits your vital signs and GPS coordinates over standard 2G SMS to emergency dispatch.
        </p>

        {/* Code Block */}
        <div className="relative bg-slate-50 border border-[var(--border)] dark:bg-slate-950 dark:border-[var(--border)] rounded-xl p-3.5 font-mono text-xs text-emerald-400 break-all select-all">
          {payload}
        </div>

        <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] mt-2 px-1">
          <span>Standard GSM-7 Encoding</span>
          <span className={`font-mono font-semibold ${charCount <= 160 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {charCount} / 160 chars (1 SMS)
          </span>
        </div>

        <div className="mt-5 space-y-2">
          <button
            onClick={handleCopy}
            className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-sm transition-colors flex items-center justify-center gap-2 shadow-md shadow-amber-500/20"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-slate-950" />
                <span>Copied to Clipboard!</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                <span>Copy SMS Packet</span>
              </>
            )}
          </button>

          <a
            href={`sms:112?body=${encodeURIComponent(payload)}`}
            className="w-full py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[var(--text-main)] text-xs font-semibold border border-[var(--border)] transition-colors flex items-center justify-center gap-2"
          >
            <ShieldAlert className="w-4 h-4 text-rose-400" />
            <span>Open in SMS App (Send to 112)</span>
          </a>
        </div>
      </div>
    </div>
  );
}

