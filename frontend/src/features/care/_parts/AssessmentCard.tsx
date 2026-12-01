import clsx from 'clsx';
import { AlertOctagon, Bot, ClipboardList, ShieldCheck, User } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Assessment, Urgency } from '@/lib/types';
import { Badge } from '@/components/ui';
import { VoiceReply } from './VoiceReply';

export const DURATION_OPTIONS = [
  { value: 'LT_1H', label: 'Less than an hour' },
  { value: '1_6H', label: '1–6 hours' },
  { value: '6_24H', label: '6–24 hours' },
  { value: '1_3D', label: '1–3 days' },
  { value: '3_7D', label: '3–7 days' },
  { value: '1_4W', label: '1–4 weeks' },
  { value: 'GT_1M', label: 'More than a month' },
] as const;
export const durationLabel = (v: string | null) => DURATION_OPTIONS.find((d) => d.value === v)?.label ?? null;

export const URGENCY_COPY: Record<Urgency, { label: string; tone: 'danger' | 'warning' | 'info'; advice: string }> = {
  EMERGENCY: { label: 'Emergency care now', tone: 'danger', advice: 'Call 112 or 108 now. Do not wait for a hospital to reply.' },
  URGENT: { label: 'Care today', tone: 'warning', advice: 'Get seen today. If things get worse, treat it as an emergency.' },
  ROUTINE: { label: 'Routine care', tone: 'info', advice: 'A regular outpatient visit should be suitable. Seek urgent care if it gets worse.' },
};

const MODEL_STATUS: Record<Assessment['model']['status'], string> = {
  OK: '',
  UNAVAILABLE: 'The symptom model could not be reached, so only the safety rules were used.',
  INVALID_OUTPUT: 'The symptom model returned an unusable answer, so only the safety rules were used.',
  DISABLED: 'No symptom model is configured for this service, so only the safety rules were used.',
};

function Section({ icon, title, source, children }: { icon: ReactNode; title: string; source: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-faint)]">
        {icon}{title}<span className="rounded bg-[var(--bg-card-subtle)] px-1.5 py-0.5 text-[10px] font-medium normal-case tracking-normal text-[var(--text-muted)]">{source}</span>
      </p>
      <div className="text-sm text-[var(--text-main)]">{children}</div>
    </div>
  );
}

/**
 * Shows an intake with every statement attributed to its source: the patient, the deterministic safety rules,
 * or the model (labelled AI-generated). `audience="hospital"` adds history/medications/allergies.
 */
export function AssessmentCard({ a, audience = 'patient', className }: { a: Assessment; audience?: 'patient' | 'hospital'; className?: string }) {
  const u = URGENCY_COPY[a.decision.urgency];
  const x = a.model.extraction;
  const modelName = a.model.name ? `${a.model.provider} · ${a.model.name}` : a.model.provider;
  return (
    <div className={clsx('space-y-4 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-card)] p-4', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={u.tone}>{u.label}</Badge>
        {a.decision.need && <Badge>{a.decision.need.label}</Badge>}
        <span className="text-xs text-[var(--text-faint)]">Not a diagnosis</span>
      </div>

      {audience === 'patient' && a.reply && <VoiceReply assessmentId={a.id} reply={a.reply} />}

      <Section icon={<User className="size-3.5" aria-hidden />} title={audience === 'hospital' ? 'Patient reported' : 'You told us'}
        source={a.reported.input_mode === 'SPEECH' ? `patient · spoken${a.reported.language ? ` (${a.reported.language})` : ''}` : 'patient · typed'}>
        <p className="whitespace-pre-line">“{a.reported.symptoms_text}”</p>
        {a.reported.symptoms_text_en && <p className="mt-0.5 text-xs text-[var(--text-muted)]">Machine translation: “{a.reported.symptoms_text_en}”</p>}
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          {[durationLabel(a.reported.duration) && `For ${durationLabel(a.reported.duration)!.toLowerCase()}`,
            a.reported.severity && `Severity ${a.reported.severity}/10`,
            a.reported.age_years != null && `Age ${a.reported.age_years}`].filter(Boolean).join(' · ')}
        </p>
        {audience === 'hospital' && (a.reported.medical_history || a.reported.medications || a.reported.allergies) && (
          <dl className="mt-2 grid gap-2 sm:grid-cols-3">
            {([['History', a.reported.medical_history], ['Medications', a.reported.medications], ['Allergies', a.reported.allergies]] as const).map(([k, v]) => (
              <div key={k}><dt className="text-xs font-medium text-[var(--text-faint)]">{k}</dt><dd className="text-sm">{v || '—'}</dd></div>
            ))}
          </dl>
        )}
      </Section>

      {a.decision.model_flagged_emergency && (
        <div role="alert" className="rounded-[var(--radius-sm)] border border-[var(--critical)] bg-[var(--critical-soft)] p-3 text-sm text-[var(--critical-ink)]">
          <strong>This may be an emergency.</strong> The symptom model thought so, although no emergency warning sign was recognised.
          {audience === 'patient' ? <> If you are worried, <a href="tel:112" className="font-bold underline">call 112</a> or <a href="tel:108" className="font-bold underline">108</a> now.</> : ' Consider calling the patient promptly.'}
        </div>
      )}

      <Section icon={<ShieldCheck className="size-3.5" aria-hidden />} title="Safety rules" source={`rules ${a.rules.version}`}>
        {a.rules.red_flags.length ? (
          <ul className="space-y-0.5">
            {a.rules.red_flags.map((f) => <li key={f.code} className="flex items-start gap-1.5 text-[var(--critical-ink)]"><AlertOctagon className="mt-0.5 size-3.5 shrink-0" aria-hidden />{f.message}</li>)}
          </ul>
        ) : <p className="text-[var(--text-muted)]">No emergency warning signs found in the description.</p>}
      </Section>

      <Section icon={<Bot className="size-3.5" aria-hidden />} title="Model summary" source={a.model.status === 'OK' ? `AI-generated · ${modelName}` : 'not available'}>
        {x ? (
          <div className="space-y-1.5">
            {x.summary_en && <p>{x.summary_en}</p>}
            {x.symptoms.length > 0 && (
              <p className="flex flex-wrap gap-1">{x.symptoms.map((s, i) => <Badge key={i}>{[s.name, s.body_site, s.onset].filter(Boolean).join(' · ')}</Badge>)}</p>
            )}
            {x.urgency_indicators.length > 0 && <p className="text-xs text-[var(--text-muted)]">Urgency indicators: {x.urgency_indicators.join('; ')}</p>}
            {x.follow_up_questions.length > 0 && (
              <div className="text-xs text-[var(--text-muted)]">
                <p className="font-medium">{audience === 'hospital' ? 'Questions to ask' : 'A clinician may ask you'}:</p>
                <ul className="list-disc pl-5">{x.follow_up_questions.map((q) => <li key={q}>{q}</li>)}</ul>
              </div>
            )}
            <p className="text-[11px] text-[var(--text-faint)]">Generated by a language model from the text above. It can be wrong; it did not lower the urgency set by the safety rules.</p>
          </div>
        ) : <p className="text-[var(--text-muted)]">{MODEL_STATUS[a.model.status]}{a.model.error ? ` (${a.model.error})` : ''}</p>}
      </Section>

      <Section icon={<ClipboardList className="size-3.5" aria-hidden />} title="Why this care level" source="rules + model">
        <ul className="list-disc space-y-0.5 pl-5 text-[var(--text-muted)]">{a.decision.basis.map((b) => <li key={b}>{b}</li>)}</ul>
        {audience === 'patient' && <p className="mt-1.5 font-medium">{u.advice}</p>}
      </Section>
      <p className="text-[11px] text-[var(--text-faint)]">{a.disclaimer}</p>
    </div>
  );
}
