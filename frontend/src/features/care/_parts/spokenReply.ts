import { api } from '@/lib/api';
import type { ReplyLanguage } from '@/lib/types';

/** How each reply language is written and which browser voices can read it (BCP 47, best first). */
export const REPLY_LANGUAGES: Record<ReplyLanguage, {
  name: string; dir: 'ltr' | 'rtl'; voices: string[]; listen: string; stop: string; font?: string;
}> = {
  en: { name: 'English', dir: 'ltr', voices: ['en-IN', 'en-GB', 'en-US', 'en'], listen: 'Listen', stop: 'Stop' },
  hi: { name: 'हिन्दी', dir: 'ltr', voices: ['hi-IN', 'hi'], listen: 'सुनें', stop: 'रोकें' },
  ur: {
    name: 'اردو', dir: 'rtl', voices: ['ur-IN', 'ur-PK', 'ur'], listen: 'سنیں', stop: 'روکیں',
    font: "'Noto Nastaliq Urdu', 'Jameel Noori Nastaleeq', 'Urdu Typesetting', 'Noto Naskh Arabic', serif",
  },
  pa: { name: 'ਪੰਜਾਬੀ', dir: 'ltr', voices: ['pa-IN', 'pa-Guru-IN', 'pa'], listen: 'ਸੁਣੋ', stop: 'ਰੋਕੋ' },
};

export const replyLanguage = (code: string | undefined | null): ReplyLanguage =>
  code && code in REPLY_LANGUAGES ? (code as ReplyLanguage) : 'en';

/** The best installed browser voice for a reply language, or null (then the browser cannot read it). */
export function pickVoice<V extends Pick<SpeechSynthesisVoice, 'lang' | 'localService'>>(
  voices: readonly V[], language: ReplyLanguage,
): V | null {
  const norm = (l: string) => l.replace(/_/g, '-').toLowerCase();
  for (const want of REPLY_LANGUAGES[language].voices.map(norm)) {
    const matches = voices.filter((v) => (want.includes('-') ? norm(v.lang) === want : norm(v.lang).split('-')[0] === want));
    if (matches.length) return matches.find((v) => v.localService) ?? matches[0];
  }
  return null;
}

// Spoken intake → read the reply aloud once, on the results page that follows. Kept in memory only, so a reload
// or a later visit never starts talking by itself.
const autoplay = new Set<string>();
export const markAutoplay = (assessmentId: string) => { autoplay.add(assessmentId); };
export const isAutoplayPending = (assessmentId: string) => autoplay.has(assessmentId);
export const clearAutoplay = (assessmentId: string) => { autoplay.delete(assessmentId); };

// Audio from the server voice, cached per text for this page session (replies are short and repeat).
const audioCache = new Map<string, string>();
export async function serverAudioUrl(language: ReplyLanguage, text: string): Promise<string> {
  const key = `${language}\u0000${text}`;
  const hit = audioCache.get(key);
  if (hit) return hit;
  const blob = await api<Blob>('/speech/tts', {
    method: 'POST', body: { text, language }, blob: true, timeoutMs: 45_000, headers: { Accept: 'audio/wav, application/json' },
  });
  const url = URL.createObjectURL(blob);
  audioCache.set(key, url);
  return url;
}
