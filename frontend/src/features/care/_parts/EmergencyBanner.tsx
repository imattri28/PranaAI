import { AlertOctagon, Phone } from 'lucide-react';

/**
 * Safety-critical emergency guidance. Always shows direct tel: links and never blocks them behind any other step.
 * `role="alert"` makes screen readers announce it as soon as it appears.
 */
export function EmergencyBanner({ title = 'This may be an emergency', messages, advice, mentalHealth, compact }: {
  title?: string; messages: string[]; advice?: string; mentalHealth?: boolean; compact?: boolean;
}) {
  return (
    <div role="alert" aria-live="assertive"
      className="rounded-[var(--radius-md)] border-2 border-[var(--critical)] bg-[var(--critical-soft)] p-4 text-[var(--critical-ink)] shadow-[var(--shadow-md)] sm:p-5">
      <div className="flex items-start gap-3">
        <AlertOctagon className="mt-0.5 size-6 shrink-0 text-[var(--critical)]" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold leading-snug">{title}</p>
          {messages.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-sm">{messages.map((m) => <li key={m}>{m}</li>)}</ul>
          )}
          {!compact && (
            <p className="mt-2 text-sm font-medium">
              {advice ?? 'Call 112 or 108 now. Do not wait for a hospital to reply. If it is safe, go to the nearest emergency department.'}
            </p>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <a href="tel:112" className="inline-flex h-12 items-center justify-center gap-2 rounded-[var(--radius-sm)] bg-[var(--critical)] px-5 text-base font-bold text-white shadow-sm hover:bg-[var(--critical-dark)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--critical)]">
              <Phone className="size-5" aria-hidden />Call 112
            </a>
            <a href="tel:108" className="inline-flex h-12 items-center justify-center gap-2 rounded-[var(--radius-sm)] bg-[var(--critical)] px-5 text-base font-bold text-white shadow-sm hover:bg-[var(--critical-dark)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--critical)]">
              <Phone className="size-5" aria-hidden />Ambulance 108
            </a>
            {mentalHealth && (
              <a href="tel:14416" className="col-span-2 inline-flex h-12 items-center justify-center gap-2 rounded-[var(--radius-sm)] border-2 border-[var(--critical)] bg-[var(--bg-card)] px-5 text-base font-bold text-[var(--critical-ink)] sm:col-span-1">
                <Phone className="size-5" aria-hidden />Tele-MANAS 14416
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
