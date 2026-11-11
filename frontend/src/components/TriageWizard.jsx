import React, { useState } from 'react';
import { Mic, Activity, ArrowRight, ShieldAlert } from 'lucide-react';
import { fetchJSON, API, getUserPos } from '../api';

const QUICK_SYMPTOMS = [
  { label: 'Chest pain / pressure', value: 'chest pain, sweating, left arm pressure' },
  { label: 'Severe breathlessness', value: 'breathlessness, difficulty breathing, wheezing' },
  { label: 'Stroke / facial droop', value: 'stroke, facial droop, slurred speech, one-sided weakness' },
  { label: 'Heavy bleeding / wound', value: 'severe bleeding, deep wound, blood loss' },
  { label: 'Road accident / trauma', value: 'road accident, collision, trauma, injury' },
  { label: 'Seizure / unresponsive', value: 'seizure, convulsions, fits, unresponsive' },
  { label: 'Pregnancy emergency', value: 'pregnancy bleeding, intense labour pain' },
  { label: 'Acute stomach pain', value: 'severe abdominal pain, vomiting' },
  { label: 'High fever & chills', value: 'high fever, cold, cough, weakness' }
];

export default function TriageWizard({ onTriageComplete, onToast }) {
  const [patientName, setPatientName] = useState('Ravi Sharma');
  const [phone, setPhone] = useState('9876543210');
  const [symText, setSymText] = useState('');
  const [lang, setLang] = useState('en-IN');
  const [age, setAge] = useState('45');
  const [spo2, setSpo2] = useState('94');
  const [abha, setAbha] = useState('');
  const [loading, setLoading] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [lastResult, setLastResult] = useState(null);

  const lower = symText.toLowerCase();
  const isCritical = /chest|severe|unconscious|stroke|accident|bleed|breath|breathing|saans|heart|paralysis|behosh/.test(lower);
  const isUrgent = /pain|fever|pregnan|vomit|dard|injury|fracture|burn|pet dard/.test(lower);
  const activeLevel = !symText.trim() ? 0 : isCritical ? 2 : isUrgent ? 3 : 4;

  const handleQuickSymptom = (val) => {
    setSymText(prev => prev.trim() ? `${prev.trim()}; ${val}` : val);
  };

  const handleSpeech = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      onToast?.('Speech recognition not supported in this browser. You can type symptoms instead.', 'err');
      return;
    }
    const recog = new SR();
    recog.lang = lang;
    recog.interimResults = false;
    recog.onstart = () => { setIsListening(true); onToast?.('Listening... speak clearly.', 'ok'); };
    recog.onresult = (e) => { const text = e.results[0][0].transcript; setSymText(prev => prev ? `${prev} ${text}` : text); setIsListening(false); };
    recog.onerror = () => { setIsListening(false); onToast?.('Speech input ended. You can type symptoms.', 'err'); };
    recog.onend = () => setIsListening(false);
    recog.start();
  };

  const handleTriage = async (e) => {
    e?.preventDefault();
    if (!symText.trim()) { onToast?.('Please describe symptoms first.', 'err'); return; }
    setLoading(true);
    try {
      const payload = { text: symText.trim(), language_hint: lang };
      if (age) payload.age = parseInt(age, 10);
      if (spo2) payload.vitals = { spo2: parseInt(spo2, 10) };
      if (abha.trim()) payload.abha_id = abha.trim();

      const triageResult = await fetchJSON(`${API}/api/triage`, { method: 'POST', body: JSON.stringify(payload) });
      if (!triageResult || typeof triageResult !== 'object' || Array.isArray(triageResult)) throw new Error('Invalid triage response');
      setLastResult(triageResult);

      const [lat, lon] = await getUserPos();
      const routeResult = await fetchJSON(`${API}/api/route`, {
        method: 'POST',
        body: JSON.stringify({
          lat, lon,
          mode: triageResult.mode || (triageResult.esi_level <= 2 ? 'RED' : 'AMBER'),
          esi_level: triageResult.esi_level || 2,
          required_infrastructure: triageResult.required_infrastructure || [],
          max_results: 4
        })
      });
      if (!routeResult || typeof routeResult !== 'object' || Array.isArray(routeResult)) throw new Error('Invalid route response');

      onTriageComplete?.({
        triage: triageResult,
        route: routeResult,
        coords: [lat, lon],
        patient: {
          name: patientName.trim() || 'Demo Patient',
          phone: phone.trim() || '',
          age: age ? parseInt(age, 10) : null,
          sex: 'M',
          abha_id: abha.trim() || null
        }
      });

      onToast?.(`Triage complete: Level ${triageResult.esi_level} — ${routeResult.recommendations?.length || 0} facilities mapped.`, 'ok');
      setTimeout(() => { document.getElementById('routeSection')?.scrollIntoView({ behavior: 'smooth' }); }, 200);
    } catch (err) {
      onToast?.('Evaluation failed: ' + err.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  const inputCls = "w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-[var(--text-muted)] focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20 dark:bg-slate-900 dark:text-[var(--text-main)]";
  const labelCls = "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]";

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 shadow-sm sm:p-6">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 text-rose-700 ring-1 ring-rose-100 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-900">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-xl font-bold tracking-tight text-[var(--text-main)]">Emergency triage & routing</h2>
              <p className="mt-1 text-sm text-[var(--text-muted)]">Describe symptoms to review severity indicators and facility options. For immediate danger, call <a href="tel:112" className="font-semibold text-rose-700 underline underline-offset-2 dark:text-rose-300">112</a> or <a href="tel:108" className="font-semibold text-rose-700 underline underline-offset-2 dark:text-rose-300">108</a>.</p>
              <p className="mt-1 text-[11px] text-[var(--text-faint)]">Demo inputs shown below are editable. Coordination support only.</p>
            </div>
          </div>
          <select value={lang} onChange={(e) => setLang(e.target.value)} className="rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20 dark:bg-slate-900 dark:text-[var(--text-main)]" aria-label="Language">
            <option value="en-IN">English (India)</option>
            <option value="hi-IN">Hindi</option>
            <option value="ur-IN">Urdu</option>
          </select>
        </div>

        <div className="relative mb-4">
          <label htmlFor="symptoms" className={labelCls}>Symptoms / situation</label>
          <textarea
            id="symptoms"
            value={symText}
            onChange={(e) => setSymText(e.target.value)}
            rows={4}
            placeholder="Describe what is happening (for example: sudden chest pain with breathlessness for 20 minutes)..."
            className={`${inputCls} resize-y leading-relaxed pr-12`}
          />
          <button
            type="button"
            onClick={handleSpeech}
            className={`absolute bottom-3 right-3 rounded-xl p-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${isListening ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-200 dark:hover:bg-slate-700'}`}
            title="Voice input"
            aria-label="Start voice input"
          >
            <Mic className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-5">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">Quick symptom tags</div>
          <div className="flex flex-wrap gap-2">
            {QUICK_SYMPTOMS.map((chip, idx) => (
              <button key={idx} type="button" onClick={() => handleQuickSymptom(chip.value)} className="rounded-lg border border-[var(--border)] bg-slate-50 px-3 py-1.5 text-left text-xs font-medium text-slate-700 transition hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-slate-900/50 dark:text-slate-300 dark:hover:bg-teal-950/30 dark:hover:text-teal-100">
                {chip.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-5 grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className={labelCls}>Patient name (demo)</label>
            <input type="text" value={patientName} onChange={(e) => setPatientName(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Contact phone (demo)</label>
            <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Age (years)</label>
            <input type="number" value={age} onChange={(e) => setAge(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>SpO₂ estimate ({spo2}%)</label>
            <input type="range" min="70" max="100" value={spo2} onChange={(e) => setSpo2(e.target.value)} className="mt-2 w-full accent-teal-600" />
          </div>
        </div>

        <div className="mb-5 rounded-xl border border-[var(--border)] bg-slate-50 p-3 dark:bg-slate-900/40">
          <div className="mb-2 flex items-center justify-between gap-3 text-xs">
            <span className="font-semibold text-[var(--text-muted)]">Estimated severity indicator</span>
            <span className="font-semibold text-[var(--text-main)]">
              {activeLevel === 0 ? 'Awaiting symptoms' : activeLevel === 2 ? 'Higher urgency indicated' : activeLevel === 3 ? 'Urgent indicators' : 'Lower urgency indicated'}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
            <div className={`h-2 rounded-full ${activeLevel === 2 ? 'bg-rose-600' : 'bg-slate-200 dark:bg-slate-700'}`} />
            <div className={`h-2 rounded-full ${activeLevel === 3 ? 'bg-amber-500' : 'bg-slate-200 dark:bg-slate-700'}`} />
            <div className={`h-2 rounded-full ${activeLevel === 4 ? 'bg-teal-500' : 'bg-slate-200 dark:bg-slate-700'}`} />
            <div className={`h-2 rounded-full ${activeLevel === 0 ? 'bg-slate-300 dark:bg-slate-600' : 'bg-slate-200 dark:bg-slate-700'}`} />
          </div>
          <p className="mt-2 text-[11px] text-[var(--text-faint)]">Indicator is based on entered text and does not replace clinical assessment.</p>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row">
          <button type="button" onClick={handleTriage} disabled={loading || !symText.trim()} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
            <Activity className="h-4 w-4" aria-hidden="true" />
            <span>{loading ? 'Evaluating and routing...' : 'Evaluate symptoms & find facilities'}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
          {(symText.trim() || lastResult) && (
            <button type="button" onClick={() => { setSymText(''); setLastResult(null); }} className="rounded-xl border border-[var(--border)] bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-100 dark:bg-slate-800">
              Clear
            </button>
          )}
        </div>
      </section>

      {lastResult && (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-lg px-2.5 py-1 text-xs font-bold ${lastResult.esi_level <= 2 ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-200' : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200'}`}>
                ESI level {lastResult.esi_level} · {lastResult.category || 'Assessment'}
              </span>
              <span className="text-xs text-[var(--text-muted)]">{lastResult.engine || 'Triage engine'}</span>
            </div>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">{lastResult.rationale || 'Assessment summary available. Review facility options below.'}</p>
          {lastResult.required_infrastructure?.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              <span className="mr-1 text-xs font-semibold text-[var(--text-muted)]">Required capabilities:</span>
              {lastResult.required_infrastructure.map((inf, i) => (
                <span key={i} className="rounded-md border border-[var(--border)] bg-slate-50 px-2 py-0.5 text-xs text-slate-700 dark:bg-slate-900 dark:text-[var(--text-muted)]">{inf}</span>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

