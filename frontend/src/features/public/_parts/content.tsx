import clsx from 'clsx';
import type { ReactNode } from 'react';

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'emergency' | 'danger';

/** Classes matching components/ui Button, for <Link> and <a href="tel:"> elements that must look like buttons. */
export function btn(variant: BtnVariant = 'primary', size: 'sm' | 'md' | 'lg' = 'md', extra?: string) {
  return clsx(
    'inline-flex items-center justify-center gap-2 rounded-[var(--radius-sm)] font-medium transition-colors',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]',
    size === 'sm' && 'h-8 px-3 text-sm', size === 'md' && 'h-10 px-4 text-sm', size === 'lg' && 'h-12 px-5 text-base',
    variant === 'primary' && 'bg-[var(--primary)] text-white hover:bg-[var(--primary-dark)] shadow-sm',
    variant === 'secondary' && 'bg-[var(--bg-card)] text-[var(--text-main)] border border-[var(--border)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-card-subtle)]',
    variant === 'ghost' && 'text-[var(--text-muted)] hover:bg-[var(--bg-card-subtle)] hover:text-[var(--text-main)]',
    variant === 'emergency' && 'bg-[var(--critical)] text-white hover:bg-[var(--critical-dark)] shadow-sm',
    variant === 'danger' && 'bg-[var(--critical-soft)] text-[var(--critical-ink)] border border-[color-mix(in_srgb,var(--critical)_30%,transparent)]',
    extra);
}

/** Long-form page shell for public content (about, privacy, terms…). */
export function ContentPage({ eyebrow, title, intro, children, updated }:
  { eyebrow?: string; title: string; intro?: ReactNode; children: ReactNode; updated?: string }) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:py-16">
      <header className="mb-10">
        {eyebrow && <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--primary)]">{eyebrow}</p>}
        <h1 className="text-3xl font-semibold tracking-tight text-[var(--text-main)] sm:text-4xl">{title}</h1>
        {intro && <div className="mt-4 text-base leading-relaxed text-[var(--text-muted)]">{intro}</div>}
        {updated && <p className="mt-3 text-xs text-[var(--text-faint)]">{updated}</p>}
      </header>
      <div className="space-y-10">{children}</div>
    </div>
  );
}

export function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-h` : undefined} className="scroll-mt-24">
      <h2 id={id ? `${id}-h` : undefined} className="mb-3 text-xl font-semibold tracking-tight text-[var(--text-main)]">{title}</h2>
      <div className="space-y-3 text-[15px] leading-relaxed text-[var(--text-muted)] [&_a]:font-medium [&_a]:text-[var(--primary)] [&_a:hover]:underline [&_li]:pl-1 [&_strong]:text-[var(--text-main)] [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5">
        {children}
      </div>
    </section>
  );
}

export function FeatureCard({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-sm)]">
      <div className="mb-3 grid size-10 place-items-center rounded-[var(--radius-sm)] bg-[var(--primary-light)] text-[var(--primary-ink)]">{icon}</div>
      <h3 className="font-semibold text-[var(--text-main)]">{title}</h3>
      <div className="mt-1.5 text-sm leading-relaxed text-[var(--text-muted)]">{children}</div>
    </div>
  );
}

export function Steps({ items }: { items: { title: string; body: ReactNode }[] }) {
  return (
    <ol className="relative space-y-6 border-l border-[var(--border)] pl-6">
      {items.map((s, i) => (
        <li key={s.title} className="relative">
          <span className="absolute -left-[37px] grid size-7 place-items-center rounded-full border border-[var(--border)] bg-[var(--bg-card)] text-xs font-semibold text-[var(--primary)]">{i + 1}</span>
          <p className="font-semibold text-[var(--text-main)]">{s.title}</p>
          <div className="mt-1 text-sm leading-relaxed text-[var(--text-muted)]">{s.body}</div>
        </li>
      ))}
    </ol>
  );
}
