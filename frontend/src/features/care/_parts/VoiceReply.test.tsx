import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AssessmentReply } from '@/lib/types';
import { VoiceReply } from './VoiceReply';
import { clearAutoplay, isAutoplayPending, markAutoplay, pickVoice } from './spokenReply';

const UR: AssessmentReply = {
  language: 'ur', text: 'سینے میں درد دل کا دورہ ہو سکتا ہے۔ یہ ڈاکٹر کی تشخیص نہیں ہے۔', source: 'template',
  template_version: '2026.11-draft', translation_status: 'PENDING_NATIVE_REVIEW',
};

function status(languages: Record<string, string>) {
  return new Response(JSON.stringify({ available: true, reason: null, tts: { available: true, engine: 'mms-tts', languages } }),
    { status: 200, headers: { 'content-type': 'application/json' } });
}

function renderReply(reply: AssessmentReply = UR, id = 'a1') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><VoiceReply assessmentId={id} reply={reply} /></QueryClientProvider>);
}

const voice = (lang: string, localService = true) => ({ lang, localService, name: lang, voiceURI: lang, default: false });

describe('pickVoice', () => {
  it('prefers the exact regional voice, then any voice for the language', () => {
    expect(pickVoice([voice('en-US'), voice('hi-IN')], 'hi')?.lang).toBe('hi-IN');
    expect(pickVoice([voice('ur_PK')], 'ur')?.lang).toBe('ur_PK');
    expect(pickVoice([voice('en-US'), voice('en-IN')], 'en')?.lang).toBe('en-IN');
    expect(pickVoice([voice('hi-IN', false), voice('hi-IN', true)], 'hi')?.localService).toBe(true);
  });
  it('returns null when the browser has no voice for the language', () => {
    expect(pickVoice([voice('en-US'), voice('hi-IN')], 'pa')).toBeNull();
    expect(pickVoice([], 'ur')).toBeNull();
  });
});

describe('autoplay marker', () => {
  it('is pending until cleared', () => {
    markAutoplay('x');
    expect(isAutoplayPending('x')).toBe(true);
    clearAutoplay('x');
    expect(isAutoplayPending('x')).toBe(false);
  });
});

describe('VoiceReply', () => {
  let play: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    play = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(play as unknown as () => Promise<void>);
    vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:tts') });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); }); // unmount (stops audio) while the media mocks exist

  it('shows the Urdu reply right-to-left and reads it with the server voice', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => (
      String(url).endsWith('/speech/status') ? status({ ur: 'ready' })
        : new Response(new Blob(['RIFF'], { type: 'audio/wav' }), { status: 200, headers: { 'content-type': 'audio/wav' } })));
    renderReply();
    const text = screen.getByText(UR.text);
    expect(text).toHaveAttribute('lang', 'ur');
    expect(text).toHaveAttribute('dir', 'rtl');
    expect(screen.getByText(/awaiting review by a native-speaking clinician/)).toBeInTheDocument();
    const button = await screen.findByRole('button', { name: 'Listen to the reply in اردو' });
    fireEvent.click(button);
    await waitFor(() => expect(play).toHaveBeenCalled());
    const tts = f.mock.calls.find(([u]) => String(u).endsWith('/speech/tts'))!;
    expect(JSON.parse(tts[1]!.body as string)).toEqual({ text: UR.text, language: 'ur' });
    expect(await screen.findByRole('button', { name: 'Stop reading the reply' })).toBeInTheDocument();
  });

  it('hides the button when neither the server nor the browser has a voice', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => status({ ur: 'loading' }));
    renderReply();
    await waitFor(() => expect(screen.getByText(UR.text)).toBeInTheDocument());
    await new Promise((r) => setTimeout(r, 1100)); // browser voices settle after at most a second
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('falls back to the browser voice when the server voice is not ready', async () => {
    const speak = vi.fn();
    const synth = { getVoices: () => [voice('ur-IN')], speak, cancel: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    class Utterance { text: string; voice: unknown; lang = ''; rate = 1; onend: unknown; onerror: unknown; constructor(t: string) { this.text = t; } }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance, configurable: true });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => status({ ur: 'loading' }));
    try {
      renderReply();
      fireEvent.click(await screen.findByRole('button', { name: 'Listen to the reply in اردو' }));
      expect(speak).toHaveBeenCalledTimes(1);
      expect((speak.mock.calls[0][0] as Utterance).text).toBe(UR.text);
      expect((speak.mock.calls[0][0] as Utterance).lang).toBe('ur-IN');
    } finally {
      delete (window as unknown as Record<string, unknown>).speechSynthesis;
      delete (window as unknown as Record<string, unknown>).SpeechSynthesisUtterance;
    }
  });

  it('uses an on-device English voice before the server voice for English', async () => {
    const speak = vi.fn();
    const synth = { getVoices: () => [voice('en-IN', true)], speak, cancel: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    class Utterance { text: string; voice: unknown; lang = ''; rate = 1; onend: unknown; onerror: unknown; constructor(t: string) { this.text = t; } }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance, configurable: true });
    const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => status({ en: 'ready' }));
    try {
      renderReply({ ...UR, language: 'en', text: 'This is not a diagnosis.', translation_status: 'SOURCE' });
      fireEvent.click(await screen.findByRole('button', { name: 'Listen to the reply' }));
      expect(speak).toHaveBeenCalledTimes(1);
      expect(f.mock.calls.some(([u]) => String(u).endsWith('/speech/tts'))).toBe(false);
      expect(screen.queryByText(/awaiting review/)).toBeNull();
    } finally {
      delete (window as unknown as Record<string, unknown>).speechSynthesis;
      delete (window as unknown as Record<string, unknown>).SpeechSynthesisUtterance;
    }
  });

  it('reads the reply aloud once after a spoken intake', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => (
      String(url).endsWith('/speech/status') ? status({ hi: 'ready' })
        : new Response(new Blob(['RIFF'], { type: 'audio/wav' }), { status: 200, headers: { 'content-type': 'audio/wav' } })));
    markAutoplay('spoken-1');
    renderReply({ ...UR, language: 'hi', text: 'यह डॉक्टर का निदान नहीं है।' }, 'spoken-1');
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(isAutoplayPending('spoken-1')).toBe(false);
  });
});
