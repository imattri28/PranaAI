import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';
import type { Ruleset } from '@/lib/types';

export type RedFlag = Ruleset['red_flags'][number];

/** The public red-flag ruleset. Cached for the session so the emergency check works instantly while typing. */
export function useRuleset() {
  return useQuery({
    queryKey: ['matching', 'ruleset'],
    queryFn: () => get<Ruleset>('/matching/ruleset', { auth: false }),
    staleTime: 6 * 60 * 60_000,
    gcTime: 24 * 60 * 60_000,
    retry: 3,
  });
}

/** Same normalisation as backend/prana/matching/rules.py: NFKC, lower-case, collapse whitespace. */
export function normaliseText(text: string): string {
  return (text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

const compiled = new WeakMap<Ruleset, { flag: RedFlag; res: RegExp[] }[]>();

function compile(pattern: string): RegExp | null {
  // Server patterns are Python `re`; the subset used is compatible with JS. Prefer Unicode mode for Devanagari.
  try { return new RegExp(pattern, 'iu'); } catch { /* fall through */ }
  try { return new RegExp(pattern, 'i'); } catch { return null; }
}

function rulesFor(ruleset: Ruleset) {
  let c = compiled.get(ruleset);
  if (!c) {
    c = ruleset.red_flags.map((flag) => ({ flag, res: flag.patterns.map(compile).filter((r): r is RegExp => r !== null) }));
    compiled.set(ruleset, c);
  }
  return c;
}

/**
 * Minimal built-in safety net used only if the ruleset could not be downloaded (e.g. offline). It is deliberately
 * broad: over-triggering the emergency banner is preferable to missing an emergency.
 */
const FALLBACK: RedFlag[] = [
  { code: 'CHEST_PAIN', need: 'CARDIAC_EMERGENCY', message: 'Chest pain can be a heart attack.', patterns: ['chest\\s*(pain|tight|pressure)', 'heart\\s*attack'] },
  { code: 'STROKE_SIGNS', need: 'STROKE', message: 'Face drooping, arm weakness or slurred speech can be a stroke.', patterns: ['stroke', 'slurred', 'face\\s*droop', 'paralys'] },
  { code: 'BREATHING', need: 'BREATHING_DIFFICULTY', message: 'Severe difficulty breathing needs emergency care.', patterns: ["(can'?t|cannot|difficulty|trouble)\\s*breath", 'choking', 'gasping'] },
  { code: 'UNCONSCIOUS', need: 'EMERGENCY_CARE', message: 'Unconsciousness or unresponsiveness is an emergency.', patterns: ['unconscious', 'not\\s*responding', 'collapsed', 'fainted'] },
  { code: 'SEIZURE', need: 'EMERGENCY_CARE', message: 'A seizure (fit) needs urgent care.', patterns: ['seizure', 'convuls'] },
  { code: 'SEVERE_BLEEDING', need: 'MAJOR_TRAUMA', message: 'Heavy bleeding that will not stop is an emergency.', patterns: ['bleed'] },
  { code: 'MAJOR_TRAUMA', need: 'MAJOR_TRAUMA', message: 'Serious accidents and head injuries need emergency care.', patterns: ['accident', 'head\\s*injur'] },
  { code: 'POISONING', need: 'POISONING', message: 'Poisoning, overdose or snake bite needs emergency care.', patterns: ['poison', 'overdose', 'snake\\s*bite'] },
  { code: 'SUICIDE_RISK', need: 'EMERGENCY_CARE', message: 'If someone may harm themselves, get help now. Tele-MANAS: 14416.', patterns: ['suicid', 'kill\\s*(myself|himself|herself)', 'self\\s*harm'] },
];
const fallbackRuleset = { red_flags: FALLBACK } as Ruleset;

/** Red flags matched in free text. Runs synchronously on every keystroke. */
export function detectRedFlags(text: string, ruleset: Ruleset | undefined): RedFlag[] {
  const t = normaliseText(text);
  if (!t) return [];
  return rulesFor(ruleset ?? fallbackRuleset).filter(({ res }) => res.some((r) => r.test(t))).map(({ flag }) => flag);
}
