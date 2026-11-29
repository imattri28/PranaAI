import clsx from 'clsx';
import { Loader2, Mic, Square } from 'lucide-react';
import { Select, Textarea } from '@/components/ui';
import { SPEECH_LANGUAGES, type SpeechLanguage, type SpeechResult, useSpeechInput } from './speech';

/** Common presentations from the original triage wizard. They only fill the text box; nothing is decided here. */
export const QUICK_SYMPTOMS = [
  { label: 'Chest pain / pressure', value: 'chest pain and pressure' },
  { label: 'Breathing difficulty', value: 'difficulty breathing' },
  { label: 'Face droop / weakness', value: 'face drooping and arm weakness' },
  { label: 'Heavy bleeding', value: 'heavy bleeding that will not stop' },
  { label: 'Road accident / injury', value: 'road accident with injury' },
  { label: 'Fits / unconscious', value: 'had a fit and is not responding' },
  { label: 'Pregnancy problem', value: 'pregnant with bleeding or pain' },
  { label: 'Stomach pain / vomiting', value: 'stomach pain and vomiting' },
  { label: 'High fever', value: 'high fever and chills' },
  { label: 'Cough / cold', value: 'cough and cold' },
  { label: 'Fracture / sprain', value: 'possible fracture after a fall' },
  { label: 'Child unwell', value: 'my child is unwell' },
];

export function SymptomInput({ id, value, onChange, language, onLanguage, onSpoke, describedBy, invalid, showChips = true }: {
  id: string; value: string; onChange: (v: string) => void; language: SpeechLanguage;
  onLanguage: (l: SpeechLanguage) => void; onSpoke: (r: SpeechResult) => void; describedBy?: string; invalid?: boolean;
  showChips?: boolean;
}) {
  const speech = useSpeechInput((r) => {
    onChange(value.trim() ? `${value.trim()} ${r.text}` : r.text);
    onSpoke(r);
  });
  const recording = speech.phase === 'recording';
  const busy = speech.phase === 'transcribing';
  const available = speech.mode !== 'none' || speech.checking;

  return (
    <div className="space-y-3">
      <div className="relative">
        <Textarea id={id} rows={4} maxLength={2000} value={value} onChange={(e) => onChange(e.target.value)}
          aria-describedby={describedBy} aria-invalid={invalid} className="pr-16"
          placeholder="For example: “high fever and difficulty breathing since yesterday”" />
        {available && (
          <button type="button" disabled={busy} onClick={() => (recording ? speech.stop() : speech.start(language))}
            aria-pressed={recording} aria-label={recording ? 'Stop recording' : 'Speak your symptoms'}
            className={clsx('absolute bottom-2.5 right-2.5 grid size-12 place-items-center rounded-full border-2 shadow-sm transition-colors',
              recording ? 'border-[var(--critical)] bg-[var(--critical)] text-white'
                : 'border-[var(--primary)] bg-[var(--bg-card)] text-[var(--primary)] hover:bg-[var(--primary-light)]',
              busy && 'opacity-60')}>
            {busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : recording ? <Square className="size-4 fill-current" aria-hidden /> : <Mic className="size-5" aria-hidden />}
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]" aria-live="polite">
        <label htmlFor={`${id}-lang`} className="font-medium">Speak in</label>
        <Select id={`${id}-lang`} value={language} onChange={(e) => onLanguage(e.target.value as SpeechLanguage)} className="h-8 w-auto py-0 text-xs">
          {SPEECH_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
        </Select>
        {recording && (
          <span className="inline-flex items-center gap-2 font-medium text-[var(--critical-ink)]">
            <span className="relative inline-block h-2 w-16 overflow-hidden rounded-full bg-[var(--bg-card-subtle)]" aria-hidden>
              <span className="absolute inset-y-0 left-0 bg-[var(--critical)] transition-[width]" style={{ width: `${Math.round(speech.level * 100)}%` }} />
            </span>
            Recording {speech.seconds}s / {speech.maxSeconds}s — press the square to finish
            {speech.interim && <em className="font-normal">“{speech.interim}”</em>}
          </span>
        )}
        {busy && <span className="font-medium">Turning your voice into text…</span>}
        {!recording && !busy && available && !speech.error && (
          <span>{speech.mode === 'server' ? 'Tap the microphone, speak, then tap again. Your voice is converted on this server and not stored.' : 'Tap the microphone and speak.'}</span>
        )}
        {!available && !speech.checking && <span>Voice input is not available here — please type.</span>}
        {speech.error && <span role="alert" className="font-medium text-[var(--critical-ink)]">{speech.error}</span>}
      </div>
      {showChips && (
        <div>
          <p className="mb-1.5 text-xs font-medium text-[var(--text-faint)]">Or tap what applies</p>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_SYMPTOMS.map((q) => (
              <button key={q.label} type="button" onClick={() => onChange(value.trim() ? `${value.trim().replace(/[,.;]$/, '')}, ${q.value}` : q.value)}
                className="rounded-full border border-[var(--border)] bg-[var(--bg-card)] px-3 py-1 text-xs font-medium text-[var(--text-main)] hover:border-[var(--primary)] hover:bg-[var(--primary-light)]">
                {q.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
