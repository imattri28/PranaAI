import clsx from 'clsx';
import { Mic, MicOff } from 'lucide-react';
import { Select, Textarea } from '@/components/ui';
import { SPEECH_LANGUAGES, type SpeechLanguage, useSpeechInput } from './speech';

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

export function SymptomInput({ id, value, onChange, language, onLanguage, onSpoke, describedBy, invalid }: {
  id: string; value: string; onChange: (v: string) => void; language: SpeechLanguage;
  onLanguage: (l: SpeechLanguage) => void; onSpoke: () => void; describedBy?: string; invalid?: boolean;
}) {
  const append = (t: string) => onChange(value.trim() ? `${value.trim()} ${t}` : t);
  const speech = useSpeechInput((t) => { append(t); onSpoke(); });

  return (
    <div className="space-y-3">
      <div className="relative">
        <Textarea id={id} rows={4} maxLength={2000} value={value} onChange={(e) => onChange(e.target.value)}
          aria-describedby={describedBy} aria-invalid={invalid} className="pr-14"
          placeholder="For example: “high fever and difficulty breathing since yesterday”" />
        {speech.supported && (
          <button type="button" onClick={() => (speech.listening ? speech.stop() : speech.start(language))}
            aria-pressed={speech.listening} aria-label={speech.listening ? 'Stop listening' : 'Speak your symptoms'}
            className={clsx('absolute bottom-2.5 right-2.5 grid size-10 place-items-center rounded-full border transition-colors',
              speech.listening ? 'animate-pulse border-[var(--critical)] bg-[var(--critical)] text-white'
                : 'border-[var(--border)] bg-[var(--bg-card)] text-[var(--primary)] hover:bg-[var(--primary-light)]')}>
            {speech.listening ? <MicOff className="size-5" aria-hidden /> : <Mic className="size-5" aria-hidden />}
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]" aria-live="polite">
        <label htmlFor={`${id}-lang`} className="font-medium">Speak in</label>
        <Select id={`${id}-lang`} value={language} onChange={(e) => onLanguage(e.target.value as SpeechLanguage)} className="h-8 w-auto py-0 text-xs">
          {SPEECH_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
        </Select>
        {speech.listening && <span className="font-medium text-[var(--critical-ink)]">Listening… {speech.interim && <em className="font-normal">“{speech.interim}”</em>}</span>}
        {!speech.supported && <span>Speech input is not available in this browser — please type.</span>}
        {speech.error && <span role="alert" className="text-[var(--warning-ink,var(--critical-ink))]">{speech.error}</span>}
      </div>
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
    </div>
  );
}
