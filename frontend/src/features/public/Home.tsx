import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Activity, ArrowRight, BadgeCheck, Building2, ClipboardCheck, Clock, Eye, Landmark, Phone, Scale, Search, ShieldCheck, Stethoscope } from 'lucide-react';
import { get } from '@/lib/api';
import { useDocumentTitle } from '@/lib/hooks';
import type { Hospital, Page } from '@/lib/types';
import { Freshness, StatusChip } from '@/components/ui';
import { btn, FeatureCard } from './_parts/content';

export default function Home() {
  useDocumentTitle('');
  const network = useQuery({
    queryKey: ['hospitals', 'directory', 'count'],
    queryFn: () => get<Page<Hospital>>('/hospitals?limit=1'),
    staleTime: 10 * 60_000,
  });
  const exampleAt = new Date(Date.now() - 12 * 60_000).toISOString();

  return (
    <>
      {/* Hero */}
      <section className="border-b border-[var(--border)] bg-[var(--bg-card)]">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 py-14 sm:py-20 lg:grid-cols-[1.15fr_1fr]">
          <div>
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-[var(--primary)]">Healthcare resource intelligence · Jammu &amp; Kashmir</p>
            <h1 className="text-4xl font-semibold leading-tight tracking-tight text-[var(--text-main)] sm:text-5xl">
              Find the right hospital, with availability you can judge for yourself.
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-[var(--text-muted)]">
              Prana AI connects patients, hospitals and health authorities around one shared picture of beds, equipment, services and
              doctors on duty — each figure labelled with who reported it and how old it is.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/care" className={btn('primary', 'lg')}><Search className="size-5" aria-hidden />Find care</Link>
              <Link to="/network" className={btn('secondary', 'lg')}>Browse hospitals</Link>
            </div>
            {network.data && network.data.total > 0 && (
              <p className="mt-5 text-sm text-[var(--text-faint)]">
                {network.data.total} verified {network.data.total === 1 ? 'facility' : 'facilities'} currently listed
                {network.data.items[0]?.is_synthetic ? ' (this environment uses demonstration data)' : ''}.
              </p>
            )}
          </div>

          {/* Illustrative card: shows how availability is labelled. */}
          <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg-page)] p-5 shadow-[var(--shadow-md)]" aria-label="Example of how availability is shown">
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-faint)]">Example of a result</p>
            <p className="mt-2 font-semibold text-[var(--text-main)]">District hospital · 18 km · about 40 min by road</p>
            <ul className="mt-4 space-y-3">
              <li className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-[var(--text-main)]">ICU bed</span>
                <span className="flex flex-col items-end gap-0.5"><StatusChip status="AVAILABLE" available={2} /><Freshness at={exampleAt} source="PORTAL" /></span>
              </li>
              <li className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-[var(--text-main)]">Ventilator</span>
                <span className="flex flex-col items-end gap-0.5"><StatusChip status="STALE" /><span className="text-xs text-[var(--urgent-ink)]">Last report over 3 hours old</span></span>
              </li>
              <li className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-[var(--text-main)]">Cardiologist</span>
                <span className="rounded-full border border-[var(--border)] px-2 py-0.5 text-xs text-[var(--text-muted)]">Scheduled · not confirmed</span>
              </li>
            </ul>
            <p className="mt-4 border-t border-[var(--border)] pt-3 text-xs text-[var(--text-faint)]">Illustration only. Real figures come from each hospital and are never shown without their age and source.</p>
          </div>
        </div>
      </section>

      {/* Emergency */}
      <section className="mx-auto max-w-7xl px-4 pt-10">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-md)] border border-[color-mix(in_srgb,var(--critical)_30%,transparent)] bg-[var(--critical-soft)] p-5 text-[var(--critical-ink)]">
          <div className="flex items-start gap-3">
            <Phone className="mt-0.5 size-5 shrink-0" aria-hidden />
            <div>
              <p className="font-semibold">In an emergency, do not search — call now.</p>
              <p className="text-sm">Chest pain, difficulty breathing, severe bleeding, unconsciousness, stroke signs or a serious accident: call 112 or 108.</p>
            </div>
          </div>
          <div className="flex gap-2">
            <a href="tel:112" className={btn('emergency')}>Call 112</a>
            <a href="tel:108" className={btn('emergency')}>Call 108</a>
          </div>
        </div>
      </section>

      {/* Audiences */}
      <section className="mx-auto max-w-7xl px-4 py-16" aria-labelledby="who">
        <h2 id="who" className="text-2xl font-semibold tracking-tight text-[var(--text-main)]">One picture, three kinds of user</h2>
        <p className="mt-2 max-w-2xl text-[var(--text-muted)]">The same hospital-reported data serves different decisions — each with its own safeguards.</p>
        <div className="mt-8 grid gap-5 md:grid-cols-3">
          <FeatureCard icon={<Stethoscope className="size-5" aria-hidden />} title="Patients and families">
            Describe what you need, see suitable verified hospitals nearby with reported availability and the reasons for each
            suggestion, then ask a hospital to confirm it can receive you before you travel.
            <Link to="/care" className="mt-3 flex items-center gap-1 font-medium text-[var(--primary)] hover:underline">Find care <ArrowRight className="size-4" aria-hidden /></Link>
          </FeatureCard>
          <FeatureCard icon={<Building2 className="size-5" aria-hidden />} title="Hospitals">
            Report beds, equipment, services and duty rosters from a simple portal, a file upload or your hospital system. Receive and answer
            patient requests, and see where your data has gone stale.
            <Link to="/register-hospital" className="mt-3 flex items-center gap-1 font-medium text-[var(--primary)] hover:underline">Register a facility <ArrowRight className="size-4" aria-hidden /></Link>
          </FeatureCard>
          <FeatureCard icon={<Landmark className="size-5" aria-hidden />} title="District and state authorities">
            View capacity across districts, spot shortages and facilities that have stopped reporting, and plan with figures that show their
            own reliability.
            <Link to="/how-it-works#authorities" className="mt-3 flex items-center gap-1 font-medium text-[var(--primary)] hover:underline">How authorities use it <ArrowRight className="size-4" aria-hidden /></Link>
          </FeatureCard>
        </div>
      </section>

      {/* Data flow */}
      <section className="border-y border-[var(--border)] bg-[var(--bg-card)]" aria-labelledby="flow">
        <div className="mx-auto max-w-7xl px-4 py-16">
          <h2 id="flow" className="text-2xl font-semibold tracking-tight text-[var(--text-main)]">How information flows</h2>
          <ol className="mt-8 grid gap-6 md:grid-cols-4">
            {[
              { Icon: Activity, title: 'Hospitals report', body: 'Staff update counts in the portal, or the hospital’s own system sends them automatically. Every change is recorded.' },
              { Icon: Clock, title: 'Freshness is labelled', body: 'Each figure carries its age and source. Once it passes the hospital’s update interval it is marked out of date.' },
              { Icon: Search, title: 'Patients discover', body: 'Transparent rules match a need to hospitals that offer it, ranked by capability, availability and travel time — with reasons shown.' },
              { Icon: ClipboardCheck, title: 'Hospitals confirm', body: 'A patient can ask a hospital to confirm. The hospital replies; it decides on arrival. Nothing is booked automatically.' },
            ].map((s, i) => (
              <li key={s.title} className="relative">
                <div className="flex items-center gap-3">
                  <span className="grid size-10 place-items-center rounded-full bg-[var(--primary-light)] text-[var(--primary-ink)]"><s.Icon className="size-5" aria-hidden /></span>
                  <span className="text-xs font-semibold text-[var(--text-faint)]">Step {i + 1}</span>
                </div>
                <p className="mt-3 font-semibold text-[var(--text-main)]">{s.title}</p>
                <p className="mt-1 text-sm leading-relaxed text-[var(--text-muted)]">{s.body}</p>
              </li>
            ))}
          </ol>
          <Link to="/how-it-works" className={btn('secondary', 'md', 'mt-8')}>Read how it works</Link>
        </div>
      </section>

      {/* Principles */}
      <section className="mx-auto max-w-7xl px-4 py-16" aria-labelledby="principles">
        <h2 id="principles" className="text-2xl font-semibold tracking-tight text-[var(--text-main)]">Safety principles</h2>
        <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <FeatureCard icon={<Phone className="size-5" aria-hidden />} title="Emergencies come first">
            Warning signs in what you type trigger emergency guidance immediately, on your device, before any search. 112 and 108 are always one tap away.
          </FeatureCard>
          <FeatureCard icon={<Eye className="size-5" aria-hidden />} title="No figure without its age">
            Availability is never shown as simply “available”. You always see when it was reported and by whom, and stale data is marked.
          </FeatureCard>
          <FeatureCard icon={<Scale className="size-5" aria-hidden />} title="Explainable, not a black box">
            Suggestions use published, deterministic rules — not a diagnosis and not a language model. Every result shows why it ranked where it did. No paid placement.
          </FeatureCard>
          <FeatureCard icon={<ShieldCheck className="size-5" aria-hidden />} title="Your data, your consent">
            We collect the minimum. Your details reach a hospital only when you send it a request and agree to share them.
          </FeatureCard>
        </div>
      </section>

      {/* Hospitals CTA */}
      <section className="mx-auto max-w-7xl px-4 pb-16">
        <div className="flex flex-wrap items-center justify-between gap-6 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg-card)] p-6 sm:p-8">
          <div className="flex items-start gap-4">
            <BadgeCheck className="mt-1 size-7 shrink-0 text-[var(--primary)]" aria-hidden />
            <div>
              <h2 className="text-xl font-semibold text-[var(--text-main)]">Run a hospital, CHC or nursing home in J&amp;K?</h2>
              <p className="mt-1 max-w-xl text-sm text-[var(--text-muted)]">Joining is free. Your facility is verified before it is shown to patients, and you control what is reported.</p>
            </div>
          </div>
          <Link to="/register-hospital" className={btn('primary', 'lg')}>Register your facility</Link>
        </div>
      </section>
    </>
  );
}
