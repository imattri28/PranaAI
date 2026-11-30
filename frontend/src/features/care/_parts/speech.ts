import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api, get } from '@/lib/api';

/**
 * Speech input languages. `whisper` is the code sent to the local Whisper service. Punjabi is not offered for speech:
 * Whisper "small" wrote it in Devanagari or Latin gibberish in tests, and its English translation (which the safety
 * rules read) was unreliable. Typed Punjabi (Gurmukhi) is supported and gets a Punjabi reply.
 */
export const SPEECH_LANGUAGES = [
  { code: 'en-IN', whisper: 'en', label: 'English' },
  { code: 'hi-IN', whisper: 'hi', label: 'हिन्दी Hindi' },
  { code: 'ur-IN', whisper: 'ur', label: 'اردو Urdu' },
] as const;
export type SpeechLanguage = (typeof SPEECH_LANGUAGES)[number]['code'];

/** `language` is what the speech service detected (Whisper), or the chosen language for the browser engine. */
export interface SpeechResult { text: string; textEn: string | null; engine: 'server' | 'browser'; language: string }

export interface SpeechStatus {
  available: boolean;
  reason: string | null;
  device?: string | null;
  /** Spoken replies: per-language voice state on the server ("ready", "loading", "not_loaded", "error"). */
  tts?: { available: boolean; engine: string | null; languages: Record<string, string> };
}

/** Server speech status, shared by voice input and spoken replies (one request, cached for a minute). */
export function useSpeechStatus() {
  return useQuery({
    queryKey: ['speech', 'status'], staleTime: 60_000, retry: false,
    queryFn: () => get<SpeechStatus>('/speech/status', { auth: false }),
  });
}

const MAX_SECONDS = 60;

// ---- browser Web Speech API (fallback only: unsupported in Firefox/Brave, sends audio to the browser vendor)
interface RecognitionResultEvent { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }
interface Recognition {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  onresult: ((e: RecognitionResultEvent) => void) | null; onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null; start: () => void; stop: () => void; abort: () => void;
}
type RecognitionCtor = new () => Recognition;
function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const MIC_ERRORS: Record<string, string> = {
  NotAllowedError: 'Microphone permission was not given. Allow the microphone for this site in your browser, or type instead.',
  NotFoundError: 'No microphone was found. Please type instead.',
  NotReadableError: 'The microphone is being used by another app. Close it and try again, or type.',
  SecurityError: 'The microphone only works on a secure (https) address. Please type instead.',
};
const BROWSER_ERRORS: Record<string, string> = {
  'not-allowed': MIC_ERRORS.NotAllowedError,
  'no-speech': 'We did not hear anything. Try again closer to the microphone, or type instead.',
  'audio-capture': MIC_ERRORS.NotFoundError,
  network: 'Speech recognition needs an internet connection. Please type instead.',
};

function pickMime(): string {
  const types = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/mp4'];
  return types.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(t)) ?? '';
}

/**
 * Voice input. Preferred path: record with MediaRecorder and transcribe on this server with Whisper (works in
 * every modern browser, audio is not stored). Fallback when the server cannot transcribe: the browser's own
 * speech recognition, where available.
 */
export function useSpeechInput(onResult: (r: SpeechResult) => void) {
  const status = useSpeechStatus();
  const canRecord = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  const serverReady = !!status.data?.available && canRecord;
  const Browser = recognitionCtor();
  const mode: 'server' | 'browser' | 'none' = serverReady ? 'server' : Browser ? 'browser' : 'none';

  const [phase, setPhase] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const cb = useRef(onResult);
  cb.current = onResult;
  const cleanup = useRef<() => void>(() => undefined);
  const recRef = useRef<MediaRecorder | null>(null);
  const browserRef = useRef<Recognition | null>(null);

  useEffect(() => () => cleanup.current(), []);

  const startServer = useCallback(async (lang: SpeechLanguage) => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      setError(MIC_ERRORS[(e as DOMException).name] ?? 'Could not start the microphone. Please type instead.');
      return;
    }
    const mime = pickMime();
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks: Blob[] = [];
    // A simple input level meter so people can see that they are being heard.
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Uint8Array(analyser.frequencyBinCount);
    let raf = 0;
    const tick = () => {
      analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      setLevel(Math.min(1, peak / 64));
      raf = requestAnimationFrame(tick);
    };
    tick();
    const started = Date.now();
    const timer = window.setInterval(() => {
      const s = Math.floor((Date.now() - started) / 1000);
      setSeconds(s);
      if (s >= MAX_SECONDS && rec.state === 'recording') rec.stop();
    }, 250);
    cleanup.current = () => {
      window.clearInterval(timer); cancelAnimationFrame(raf);
      stream.getTracks().forEach((t) => t.stop()); void ctx.close().catch(() => undefined);
      if (rec.state === 'recording') rec.stop();
    };
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      cleanup.current(); cleanup.current = () => undefined;
      setLevel(0);
      const type = (rec.mimeType || mime || 'audio/webm').split(';')[0];
      const blob = new Blob(chunks, { type });
      if (blob.size < 2000) { setPhase('idle'); setError('That was too short. Hold on a moment longer, then press stop.'); return; }
      setPhase('transcribing');
      try {
        const whisper = SPEECH_LANGUAGES.find((l) => l.code === lang)?.whisper;
        const res = await api<{ text: string; text_en: string | null; language: string | null }>(`/speech/transcribe${whisper ? `?language=${whisper}` : ''}`, {
          method: 'POST', raw: blob, headers: { 'Content-Type': type }, timeoutMs: 90_000,
        });
        if (!res.text.trim()) setError('We could not make out any words. Try again, or type instead.');
        else cb.current({ text: res.text.trim(), textEn: res.text_en?.trim() || null, engine: 'server', language: res.language || whisper || lang });
      } catch (e) {
        setError(e instanceof ApiError ? e.message : 'Speech recognition failed. Please type instead.');
      } finally {
        setPhase('idle');
      }
    };
    recRef.current = rec;
    setError(null); setSeconds(0); setPhase('recording');
    rec.start(250);
  }, []);

  const startBrowser = useCallback((lang: SpeechLanguage) => {
    if (!Browser) return;
    const r = new Browser();
    r.lang = lang; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
    r.onresult = (e) => {
      let final = ''; let partial = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) final += res[0].transcript; else partial += res[0].transcript;
      }
      setInterim(partial);
      if (final.trim()) cb.current({ text: final.trim(), textEn: null, engine: 'browser', language: lang });
    };
    r.onerror = (e) => { setError(BROWSER_ERRORS[e.error] ?? 'Speech input stopped. You can type instead.'); setPhase('idle'); };
    r.onend = () => { setPhase('idle'); setInterim(''); };
    browserRef.current = r;
    setError(null);
    try { r.start(); setPhase('recording'); } catch { setError('Could not start the microphone. Please type instead.'); }
  }, [Browser]);

  // Decide the engine at tap time. If the server check has not finished yet, wait for it: falling back to the
  // browser engine just because the check was slow is what made voice input unreliable before.
  const start = useCallback(async (lang: SpeechLanguage) => {
    let available = status.data?.available;
    if (available === undefined) {
      setPhase('transcribing');
      available = (await status.refetch()).data?.available ?? false;
      setPhase('idle');
    }
    if (available && canRecord) void startServer(lang);
    else if (Browser) startBrowser(lang);
    else setError('Speech input is not available in this browser. Please type instead.');
  }, [status, canRecord, Browser, startServer, startBrowser]);

  const stop = useCallback(() => {
    if (recRef.current?.state === 'recording') recRef.current.stop();
    browserRef.current?.stop();
  }, []);

  return { mode, phase, seconds, maxSeconds: MAX_SECONDS, level, interim, error, start, stop, checking: status.isPending };
}
