import clsx from 'clsx';
import { Ambulance, HeartHandshake, Phone } from 'lucide-react';

const CALLS = [
  { n: '112', label: 'Emergency', hint: 'Police, fire, ambulance', Icon: Phone },
  { n: '108', label: 'Ambulance', hint: 'Free emergency ambulance', Icon: Ambulance },
  { n: '14416', label: 'Tele-MANAS', hint: 'Mental health crisis', Icon: HeartHandshake },
];

/**
 * Direct call buttons. Shown without sign-in (on the sign-in page itself) and never behind any other step:
 * calling is always faster than any app.
 */
export function EmergencyCallPanel({ compact, title = 'If someone may be in danger, call now' }: { compact?: boolean; title?: string }) {
  return (
    <section aria-label="Emergency numbers" className={clsx('rounded-[var(--radius-md)] border-2 border-[var(--critical)] bg-[var(--critical-soft)]', compact ? 'p-3' : 'p-4')}>
      {!compact && <p className="mb-3 text-base font-bold text-[var(--critical-ink)]">{title}</p>}
      <div className="grid grid-cols-3 gap-2">
        {CALLS.map(({ n, label, hint, Icon }) => (
          <a key={n} href={`tel:${n}`} aria-label={`Call ${n}, ${label}`}
            className="flex flex-col items-center justify-center gap-0.5 rounded-[var(--radius-sm)] bg-[var(--critical)] px-2 py-2.5 text-center text-white shadow-sm hover:bg-[var(--critical-dark)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--critical)] sm:flex-row sm:gap-2">
            <Icon className="size-5 shrink-0" aria-hidden />
            <span className="leading-tight">
              <span className="block text-lg font-bold sm:text-xl">{n}</span>
              <span className="block text-[11px] font-semibold">{label}</span>
              {!compact && <span className="hidden text-[10px] opacity-90 sm:block">{hint}</span>}
            </span>
          </a>
        ))}
      </div>
      {!compact && <p className="mt-2 text-xs text-[var(--critical-ink)]">Do not wait for this app or a hospital to reply. Prana AI does not dispatch ambulances.</p>}
    </section>
  );
}
