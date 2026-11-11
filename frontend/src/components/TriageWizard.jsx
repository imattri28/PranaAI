import React, { useState } from 'react';
import { Mic, Activity, ArrowRight, AlertTriangle, CheckCircle, ShieldAlert, Navigation } from 'lucide-react';
import { fetchJSON, API, getUserPos } from '../api';

const QUICK_SYMPTOMS = [
  { label: '🫀 Chest Pain / Pressure', value: 'chest pain, sweating, left arm pressure' },
  { label: '🫁 Severe Breathlessness', value: 'breathlessness, difficulty breathing, wheezing' },
  { label: '🧠 Stroke / Facial Droop', value: 'stroke, facial droop, slurred speech, one-sided weakness' },
  { label: '🩸 Heavy Bleeding / Wound', value: 'severe bleeding, deep wound, blood loss' },
  { label: '🚗 Road Accident / Trauma', value: 'road accident, collision, trauma, injury' },
  { label: '⚡ Sudden Seizure / Fits', value: 'seizure, convulsions, fits, unresponsive' },
  { label: '🤰 Pregnancy Emergency', value: 'pregnancy bleeding, intense labour pain' },
  { label: '🩺 Acute Stomach Pain', value: 'severe abdominal pain, vomiting' },
  { label: '🌡️ High Fever & Chills', value: 'high fever, cold, cough, weakness' }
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

  // Live severity estimation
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
      onToast?.('Speech recognition not supported in this browser. You can type above.', 'err');
      return;
    }
    const recog = new SR();
    recog.lang = lang;
    recog.interimResults = false;
    recog.onstart = () => {
      setIsListening(true);
      onToast?.('Listening... Speak your symptoms clearly.', 'ok');
    };
    recog.onresult = (e) => {
      const text = e.results[0][0].transcript;
      setSymText(prev => prev ? `${prev} ${text}` : text);
      setIsListening(false);
    };
    recog.onerror = () => {
      setIsListening(false);
      onToast?.('Speech recognition ended. You can type your symptoms.', 'err');
    };
    recog.onend = () => setIsListening(false);
    recog.start();
  };

  const handleTriage = async (e) => {
    e?.preventDefault();
    if (!symText.trim()) {
      onToast?.('Please describe your symptoms first.', 'err');
      return;
    }
    setLoading(true);
    try {
      const payload = {
        text: symText.trim(),
        language_hint: lang
      };
      if (age) payload.age = parseInt(age, 10);
      if (spo2) payload.vitals = { spo2: parseInt(spo2, 10) };
      if (abha.trim()) payload.abha_id = abha.trim();

      // 1. Triage Classification (ESI 1-5)
      const triageResult = await fetchJSON(`${API}/api/triage`, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      if (!triageResult || typeof triageResult !== 'object' || Array.isArray(triageResult)) {
        throw new Error('Invalid triage response');
      }
      setLastResult(triageResult);

      // 2. Fetch User GPS Coordinates (fallback: Katra)
      const [lat, lon] = await getUserPos();

      // 3. Calculate Mountain Hospital Routing & Survival Scores
      const routeResult = await fetchJSON(`${API}/api/route`, {
        method: 'POST',
        body: JSON.stringify({
          lat,
          lon,
          mode: triageResult.mode || (triageResult.esi_level <= 2 ? 'RED' : 'AMBER'),
          esi_level: triageResult.esi_level || 2,
          required_infrastructure: triageResult.required_infrastructure || [],
          max_results: 4
        })
      });
      if (!routeResult || typeof routeResult !== 'object' || Array.isArray(routeResult)) {
        throw new Error('Invalid route response');
      }

      onTriageComplete?.({
        triage: triageResult,
        route: routeResult,
        coords: [lat, lon],
        patient: {
          name: patientName.trim() || 'Ravi Sharma',
          phone: phone.trim() || '9876543210',
          age: age ? parseInt(age, 10) : 45,
          sex: 'M',
          abha_id: abha.trim() || null
        }
      });

      onToast?.(`Triage Complete: Level ${triageResult.esi_level} — ${routeResult.recommendations?.length || 0} hospitals mapped.`, 'ok');

      // Scroll smoothly to hospital route section
      setTimeout(() => {
        document.getElementById('routeSection')?.scrollIntoView({ behavior: 'smooth' });
      }, 200);

    } catch (err) {
      onToast?.('Evaluation failed: ' + err.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Input Card */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl relative overflow-hidden">
        <div className="flex items-center justify-between flex-wrap gap-4 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-rose-500/10 text-rose-400 border border-rose-500/20 rounded-xl">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-lg text-slate-100 font-['Plus_Jakarta_Sans']">
                Emergency AI Triage &amp; Golden Hour Dispatch
              </h3>
              <p className="text-xs text-slate-400">
                Speaks Hindi, Kashmiri, Urdu, and English &bull; Zero external API dependencies
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={lang}
              onChange={(e) => setLang(e.target.value)}
              className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded-xl px-3 py-1.5 focus:outline-none focus:border-emerald-500 font-medium"
            >
              <option value="en-IN">English (India)</option>
              <option value="hi-IN">हिन्दी (Hindi)</option>
              <option value="ur-IN">اردو (Urdu)</option>
            </select>
          </div>
        </div>

        {/* Symptoms Textarea */}
        <div className="relative mb-4">
          <textarea
            value={symText}
            onChange={(e) => setSymText(e.target.value)}
            rows={3}
            placeholder="Describe what is happening (e.g. 'Sudden crushing chest pain radiating to left arm with breathlessness since 20 minutes')..."
            className="w-full bg-slate-950 border border-slate-800 rounded-xl p-4 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 leading-relaxed"
          />

          <button
            type="button"
            onClick={handleSpeech}
            className={`absolute right-3 bottom-3.5 p-2 rounded-xl transition-all ${
              isListening
                ? 'bg-rose-500 text-white animate-pulse shadow-lg shadow-rose-500/50'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
            }`}
            title="Voice input"
          >
            <Mic className="w-4 h-4" />
          </button>
        </div>

        {/* 9 Clinical Quick-Symptom Chips */}
        <div className="mb-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
            Instant Clinical Symptom Tags
          </div>
          <div className="flex flex-wrap gap-2">
            {QUICK_SYMPTOMS.map((chip, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => handleQuickSymptom(chip.value)}
                className="text-xs py-1.5 px-3 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 border border-slate-700 hover:border-slate-600 transition-all active:scale-95 text-left"
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>

        {/* Patient Demographics & Vitals Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-5 pt-3 border-t border-slate-800">
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              Patient Full Name
            </label>
            <input
              type="text"
              placeholder="e.g. Ravi Sharma"
              value={patientName}
              onChange={(e) => setPatientName(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-slate-100 placeholder-slate-600 focus:outline-none focus:border-emerald-500 font-medium"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              Contact Phone
            </label>
            <input
              type="tel"
              placeholder="e.g. 9876543210"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-slate-100 placeholder-slate-600 focus:outline-none focus:border-emerald-500 font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              Age (Years)
            </label>
            <input
              type="number"
              placeholder="e.g. 45"
              value={age}
              onChange={(e) => setAge(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-slate-100 placeholder-slate-600 focus:outline-none focus:border-emerald-500 font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              SpO2 ({spo2}%)
            </label>
            <input
              type="range"
              min="70"
              max="100"
              value={spo2}
              onChange={(e) => setSpo2(e.target.value)}
              className="w-full accent-emerald-500 cursor-pointer mt-1"
            />
          </div>
        </div>

        {/* 5-Level Severity Indicator */}
        <div className="mb-5 p-3 rounded-xl bg-slate-950/60 border border-slate-800/80">
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="font-semibold text-slate-400">Predicted Triage Severity:</span>
            <span className="font-bold text-slate-200">
              {activeLevel === 1 ? 'ESI-1 Resuscitation (Immediate)' :
               activeLevel === 2 ? 'ESI-2 Emergent (High Risk)' :
               activeLevel === 3 ? 'ESI-3 Urgent (Multi-resource)' :
               activeLevel === 4 ? 'ESI-4 Less Urgent' :
               activeLevel === 5 ? 'ESI-5 Non-urgent' : 'Awaiting Symptoms'}
            </span>
          </div>
          <div className="grid grid-cols-5 gap-1.5 h-2">
            <div className={`rounded-full transition-all ${activeLevel === 1 ? 'bg-rose-600 ring-2 ring-rose-500/50' : 'bg-slate-800'}`} />
            <div className={`rounded-full transition-all ${activeLevel === 2 ? 'bg-rose-500 ring-2 ring-rose-500/50' : 'bg-slate-800'}`} />
            <div className={`rounded-full transition-all ${activeLevel === 3 ? 'bg-amber-500 ring-2 ring-amber-500/50' : 'bg-slate-800'}`} />
            <div className={`rounded-full transition-all ${activeLevel === 4 ? 'bg-emerald-500 ring-2 ring-emerald-500/50' : 'bg-slate-800'}`} />
            <div className={`rounded-full transition-all ${activeLevel === 5 ? 'bg-emerald-600 ring-2 ring-emerald-500/50' : 'bg-slate-800'}`} />
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={handleTriage}
            disabled={loading || !symText.trim()}
            className="flex-1 py-3.5 px-6 rounded-xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 disabled:opacity-50 text-slate-950 font-bold text-sm transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 active:scale-[0.99]"
          >
            <Activity className="w-4 h-4" />
            <span>{loading ? 'Evaluating Symptoms & Calculating Mountain Route...' : 'Evaluate Symptoms & Find Route'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          {(symText.trim() || lastResult) && (
            <button
              type="button"
              onClick={() => {
                setSymText('');
                setLastResult(null);
                setPatientName('Priya Sharma');
                setPhone('9876543211');
                setAge('38');
                onToast?.('Ready for next patient triage.', 'info');
              }}
              className="py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold border border-slate-700 transition-colors flex items-center justify-center gap-1.5"
            >
              <span>+ New Patient</span>
            </button>
          )}
        </div>
      </div>

      {/* Triage Result Card */}
      {lastResult && (
        <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 shadow-lg space-y-3">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800">
            <div className="flex items-center gap-2.5">
              <span className={`px-2.5 py-1 rounded-lg text-xs font-bold uppercase tracking-wider ${
                lastResult.esi_level <= 2 ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30' : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
              }`}>
                ESI Level {lastResult.esi_level} &bull; {lastResult.category || 'EMERGENT'}
              </span>
              <span className="text-xs text-slate-400 font-mono">
                {lastResult.engine || 'Deterministic Golden Hour ML'}
              </span>
            </div>
            <span className="text-xs text-emerald-400 font-bold">100% Free Triage</span>
          </div>

          <p className="text-xs text-slate-300 leading-relaxed">
            {lastResult.rationale || 'Clinical pattern matches acute emergent criteria requiring immediate facility routing.'}
          </p>

          {lastResult.required_infrastructure && lastResult.required_infrastructure.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              <span className="text-[11px] text-slate-400 font-semibold mr-1">Required Facilities:</span>
              {lastResult.required_infrastructure.map((inf, i) => (
                <span key={i} className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[11px] font-mono border border-slate-700">
                  {inf}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
