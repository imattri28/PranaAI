import { useCallback, useEffect, useRef, useState } from 'react';

/** Speech input languages (browser speech recognition). Ported from the original emergency triage wizard. */
export const SPEECH_LANGUAGES = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'hi-IN', label: 'हिन्दी Hindi' },
  { code: 'ur-IN', label: 'اردو Urdu' },
] as const;
export type SpeechLanguage = (typeof SPEECH_LANGUAGES)[number]['code'];

// Minimal typing for the Web Speech API (not in lib.dom for every TS target).
interface RecognitionResultEvent { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }
interface Recognition {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  onresult: ((e: RecognitionResultEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void; stop: () => void; abort: () => void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone permission was not given. Allow the microphone in your browser settings, or type instead.',
  'service-not-allowed': 'Speech recognition is blocked in this browser. Please type instead.',
  'no-speech': 'We did not hear anything. Try again closer to the microphone, or type instead.',
  'audio-capture': 'No microphone was found. Please type instead.',
  network: 'Speech recognition needs an internet connection. Please type instead.',
};

/**
 * Browser speech-to-text. Audio is processed by the browser's speech service (for Chrome, Google's), not by
 * Prana AI; only the resulting text is sent with the patient's intake.
 */
export function useSpeechInput(onText: (text: string) => void) {
  const Ctor = recognitionCtor();
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const cb = useRef(onText);
  cb.current = onText;

  useEffect(() => () => rec.current?.abort(), []);

  const start = useCallback((lang: SpeechLanguage) => {
    if (!Ctor) { setError('Speech input is not supported in this browser. Please type instead.'); return; }
    rec.current?.abort();
    const r = new Ctor();
    r.lang = lang;
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      let finalText = '';
      let partial = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript; else partial += res[0].transcript;
      }
      setInterim(partial);
      if (finalText.trim()) cb.current(finalText.trim());
    };
    r.onerror = (e) => { setError(ERRORS[e.error] ?? 'Speech input stopped. You can type instead.'); setListening(false); };
    r.onend = () => { setListening(false); setInterim(''); };
    setError(null);
    rec.current = r;
    try { r.start(); setListening(true); } catch { setError('Could not start the microphone. Please type instead.'); }
  }, [Ctor]);

  const stop = useCallback(() => { rec.current?.stop(); }, []);

  return { supported: !!Ctor, listening, interim, error, start, stop };
}
