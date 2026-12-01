import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, MessageSquareText, Square, Volume2 } from 'lucide-react';
import { ApiError } from '@/lib/api';
import type { AssessmentReply } from '@/lib/types';
import { useSpeechStatus } from './speech';
import { clearAutoplay, isAutoplayPending, pickVoice, REPLY_LANGUAGES, replyLanguage, serverAudioUrl } from './spokenReply';

/** Installed browser voices. `settled` turns true once the list has loaded (or after a second without voices). */
function useBrowserVoices() {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => synth?.getVoices() ?? []);
  const [settled, setSettled] = useState(() => !synth || (synth.getVoices()?.length ?? 0) > 0);
  useEffect(() => {
    if (!synth) return;
    const update = () => { const v = synth.getVoices(); setVoices(v); if (v.length) setSettled(true); };
    synth.addEventListener?.('voiceschanged', update);
    const t = window.setTimeout(() => setSettled(true), 1000);
    update();
    return () => { synth.removeEventListener?.('voiceschanged', update); window.clearTimeout(t); };
  }, [synth]);
  return { voices, settled };
}

/**
 * The patient's reply in their own language, with Listen / Stop. Voice: the local server voice when it is ready
 * for the language, else the browser's own voice for that language; with neither, no button is shown.
 * English is the exception: an on-device browser English voice is clearer than the server's MMS English voice
 * (which garbles "chest pain" and "heart attack"), so it is used first when the device has one.
 */
export function VoiceReply({ assessmentId, reply }: { assessmentId: string; reply: AssessmentReply }) {
  const language = replyLanguage(reply.language);
  const meta = REPLY_LANGUAGES[language];
  const status = useSpeechStatus();
  const { voices, settled } = useBrowserVoices();
  const browserVoice = pickVoice(voices, language);
  const serverReady = status.data?.tts?.languages?.[language] === 'ready';
  const canSpeak = serverReady || !!browserVoice;
  const known = !status.isPending && settled;

  const [phase, setPhase] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [engine, setEngine] = useState<'server' | 'browser' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const runRef = useRef(0); // bumped on every start/stop so a late response cannot start playing

  const halt = useCallback(() => {
    runRef.current += 1;
    if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; }
    if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
  }, []);
  const stop = useCallback(() => { halt(); setPhase('idle'); }, [halt]);
  useEffect(() => halt, [halt]);

  const speakWithBrowser = useCallback((run: number) => {
    if (!browserVoice || typeof SpeechSynthesisUtterance === 'undefined') return false;
    const u = new SpeechSynthesisUtterance(reply.text);
    u.voice = browserVoice; u.lang = browserVoice.lang; u.rate = 0.95;
    u.onend = () => { if (runRef.current === run) setPhase('idle'); };
    u.onerror = () => { if (runRef.current === run) setPhase('idle'); };
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
    setEngine('browser'); setPhase('playing');
    return true;
  }, [browserVoice, reply.text]);

  const play = useCallback(async () => {
    halt();
    const run = runRef.current;
    setError(null); setHint(null);
    if (language === 'en' && browserVoice?.localService && speakWithBrowser(run)) return;
    if (serverReady) {
      setPhase('loading');
      try {
        const url = await serverAudioUrl(language, reply.text);
        if (runRef.current !== run) return;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => { if (runRef.current === run) setPhase('idle'); };
        await audio.play();
        if (runRef.current !== run) { audio.pause(); return; }
        setEngine('server'); setPhase('playing');
        return;
      } catch (e) {
        if (runRef.current !== run) return;
        if ((e as DOMException)?.name === 'NotAllowedError') {  // the browser blocked playback without a tap
          setPhase('idle'); setHint('Tap Listen to hear this reply.');
          return;
        }
        if (speakWithBrowser(run)) return;
        setPhase('idle');
        setError(e instanceof ApiError ? e.message : 'The reply could not be played. You can read it above.');
        return;
      }
    }
    if (!speakWithBrowser(run)) { setPhase('idle'); setError('No voice for this language is available on this device.'); }
  }, [halt, serverReady, language, reply.text, speakWithBrowser, browserVoice]);

  // Spoken intake: read the reply aloud once. Deferred a tick so React's development double-mount cannot cancel it.
  useEffect(() => {
    if (!known || !canSpeak || !isAutoplayPending(assessmentId)) return;
    const t = window.setTimeout(() => { clearAutoplay(assessmentId); void play(); }, 250);
    return () => window.clearTimeout(t);
  }, [known, canSpeak, assessmentId, play]);

  const label = phase === 'playing' ? `Stop reading the reply` : phase === 'loading' ? 'Preparing the audio. Tap to cancel'
    : `Listen to the reply${language === 'en' ? '' : ` in ${meta.name}`}`;
  return (
    <div className="space-y-2 rounded-[var(--radius-sm)] border border-[color-mix(in_srgb,var(--primary)_30%,transparent)] bg-[var(--primary-light)] p-3">
      <p className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--primary-ink)]">
        <MessageSquareText className="size-3.5" aria-hidden />Our reply
        <span className="rounded bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] font-medium normal-case tracking-normal text-[var(--text-muted)]">pre-written · {meta.name}</span>
      </p>
      <p lang={language} dir={meta.dir} className="text-base leading-relaxed text-[var(--text-main)]"
        style={meta.font ? { fontFamily: meta.font, lineHeight: 2.1 } : undefined}>
        {reply.text}
      </p>
      <div className="flex flex-wrap items-center gap-2" aria-live="polite">
        {known && canSpeak && (
          <button type="button" onClick={() => (phase === 'idle' ? void play() : stop())} aria-label={label}
            className="inline-flex h-9 items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--primary)] bg-[var(--bg-card)] px-3 text-sm font-medium text-[var(--primary)] hover:bg-[var(--primary-light)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]">
            {phase === 'loading' ? <Loader2 className="size-4 animate-spin" aria-hidden />
              : phase === 'playing' ? <Square className="size-3.5 fill-current" aria-hidden /> : <Volume2 className="size-4" aria-hidden />}
            {phase === 'loading' ? 'Preparing audio…' : phase === 'playing' ? 'Stop' : 'Listen'}
            {language !== 'en' && phase !== 'loading' && (
              <span lang={language} className="font-normal">· {phase === 'playing' ? meta.stop : meta.listen}</span>
            )}
          </button>
        )}
        {phase === 'playing' && engine && (
          <span className="text-xs text-[var(--text-muted)]">{engine === 'server' ? 'Read by a voice on this server' : 'Read by your browser’s voice'}</span>
        )}
        {hint && <span className="text-xs text-[var(--text-muted)]">{hint}</span>}
        {error && <span role="alert" className="text-xs font-medium text-[var(--critical-ink)]">{error}</span>}
      </div>
      {reply.translation_status === 'PENDING_NATIVE_REVIEW' && (
        <p className="text-[11px] text-[var(--text-faint)]">Pre-written translation, awaiting review by a native-speaking clinician.</p>
      )}
    </div>
  );
}
