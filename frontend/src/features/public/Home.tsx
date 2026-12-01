import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BadgeCheck, Building2, Clock, Landmark, Lock, MapIcon, Search, ShieldCheck, Siren, Stethoscope } from 'lucide-react';
import { time } from '@/lib/format';
import { useDocumentTitle } from '@/lib/hooks';
import { EmptyState, ErrorState } from '@/components/ui';
import { btn } from './_parts/content';
import { LiveDot, LiveFeed } from './_parts/LiveFeed';
import { NetworkMap } from './_parts/NetworkMap';
import { NetworkStats, NetworkStatsSkeleton } from './_parts/NetworkStats';
import { useOverview } from './_parts/overview';

const STEPS = [
  { title: 'Tell us what you need', body: 'Emergency warning signs are checked first, before anything else.' },
  { title: 'See hospitals that can help', body: 'Ranked by capability, reported availability and travel time, with reasons.' },
  { title: 'Ask a hospital to confirm', body: 'It replies before you travel. Availability is reported, never booked.' },
];

const AUDIENCES = [
  { to: '/care', Icon: Stethoscope, title: 'Patients & families', body: 'Find care nearby with live, time-stamped availability.' },
  { to: '/register-hospital', Icon: Building2, title: 'Hospitals', body: 'Report beds and equipment, and answer patient requests.' },
  { to: '/sign-in', Icon: Landmark, title: 'Health authorities', body: 'See capacity and reporting gaps across every district.' },
];

const TRUST = [
  { Icon: ShieldCheck, label: 'Safety rules before AI', detail: 'Fixed emergency rules run first. A local AI model then structures symptoms and can raise urgency, never lower it.' },
  { Icon: Clock, label: 'Every figure time-stamped', detail: 'Each availability figure shows who reported it and how long ago.' },
  { Icon: Lock, label: 'Shared only with your consent', detail: 'Your details reach a hospital only when you send it a request and agree to share them.' },
  { Icon: MapIcon, label: 'Open map data', detail: 'Hospitals not yet connected are listed from OpenStreetMap (© OpenStreetMap contributors).' },
];

export default function Home() {
  useDocumentTitle('');
  const overview = useOverview();

  return (
    <>
      {/* Hero: message, actions, live figures and the live network map */}
      <section className="relative isolate overflow-hidden border-b border-[var(--border)] bg-[linear-gradient(180deg,var(--bg-card),var(--bg-page))]">
        <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(55%_45%_at_78%_22%,color-mix(in_srgb,var(--primary)_13%,transparent),transparent)]" />
        <div className="mx-auto grid max-w-7xl gap-x-14 gap-y-10 px-4 pb-14 pt-10 sm:pt-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.02fr)] lg:pb-20 lg:pt-16">
          <div className="lg:col-start-1 lg:row-start-1 lg:self-end">
            <p className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--bg-card)] px-3 py-1 text-xs font-medium text-[var(--text-muted)] shadow-[var(--shadow-sm)]">
              <LiveDot />Live hospital network · Jammu &amp; Kashmir
            </p>
            <h1 className="mt-5 text-4xl font-semibold leading-[1.08] tracking-tight text-[var(--text-main)] sm:text-5xl lg:text-[3.5rem]">
              Find the right hospital, <span className="text-[var(--primary)]">right now.</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-[var(--text-muted)]">
              Beds, equipment and doctors on duty, reported live by hospitals across Jammu &amp; Kashmir, so you know where to go before you set off.
            </p>
            <div className="mt-8 grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
              <Link to="/care" className={btn('primary', 'lg', 'col-span-2 px-6 sm:col-auto')}><Search className="size-5" aria-hidden />Find care</Link>
              <Link to="/care?mode=emergency" className={btn('emergency', 'lg', 'whitespace-nowrap max-sm:px-3')} aria-label="Emergency: find emergency care now">
                <Siren className="size-5" aria-hidden />Emergency
              </Link>
              <Link to="/network" className={btn('secondary', 'lg', 'whitespace-nowrap max-sm:px-3')}>Browse hospitals</Link>
            </div>
          </div>

          <figure className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg-card)] p-4 shadow-[var(--shadow-lg)] sm:p-6 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-center">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold tracking-tight text-[var(--text-main)]">Live network</h2>
              <span className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-muted)]">
                <LiveDot /><span>Live{overview.data && <span className="font-normal text-[var(--text-faint)]"> · as of {time(overview.data.generated_at)}</span>}</span>
              </span>
            </div>
            {overview.isPending ? (
              <div className="grid aspect-[5/6] place-items-center rounded-[var(--radius-md)] bg-[var(--bg-card-subtle)] motion-safe:animate-pulse" role="status">
                <span className="text-sm text-[var(--text-faint)]">Loading the live network…</span>
              </div>
            ) : overview.isError ? (
              <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
            ) : overview.data.hospitals.length === 0 && overview.data.listings.length === 0 ? (
              <EmptyState icon={<MapIcon className="size-8" aria-hidden />} title="No hospitals on the map yet">
                Connected hospitals appear here as soon as they are verified.
              </EmptyState>
            ) : (
              <NetworkMap data={overview.data} />
            )}
            <figcaption className="mt-3 border-t border-[var(--border)] pt-3 text-[11px] text-[var(--text-faint)]">
              Hover or tap a hospital for details. Map data{' '}
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-[var(--text-muted)]">
                © OpenStreetMap contributors
              </a>.
            </figcaption>
          </figure>

          <div className="lg:col-start-1 lg:row-start-2 lg:self-start">
            {overview.isPending ? <NetworkStatsSkeleton />
              : overview.isError ? <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
                : <NetworkStats data={overview.data} />}
          </div>
        </div>
      </section>

      {/* Live feed + how it works */}
      <section className="mx-auto max-w-7xl px-4 py-14 sm:py-20">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-16">
          <LiveFeed query={overview} />
          <div aria-labelledby="how" className="lg:self-center">
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--primary)]">How it works</p>
            <h2 id="how" className="mt-2 text-2xl font-semibold tracking-tight text-[var(--text-main)] sm:text-3xl">Three steps to the right hospital</h2>
            <ol className="mt-8 space-y-7">
              {STEPS.map((s, i) => (
                <li key={s.title} className="relative flex gap-4">
                  {i < STEPS.length - 1 && <span aria-hidden className="absolute left-[17px] top-10 h-[calc(100%-6px)] w-px bg-[var(--border)]" />}
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--primary)] text-sm font-semibold text-white">{i + 1}</span>
                  <div className="pt-1">
                    <p className="font-semibold text-[var(--text-main)]">{s.title}</p>
                    <p className="mt-0.5 text-sm leading-relaxed text-[var(--text-muted)]">{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <Link to="/how-it-works" className="mt-8 inline-flex items-center gap-1 rounded-md text-sm font-medium text-[var(--primary)] hover:underline">
              More on how it works <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        </div>
      </section>

      {/* Audiences + commitments */}
      <section className="border-y border-[var(--border)] bg-[var(--bg-card)]" aria-labelledby="who">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:py-16">
          <h2 id="who" className="text-2xl font-semibold tracking-tight text-[var(--text-main)] sm:text-3xl">One live picture, three ways to use it</h2>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {AUDIENCES.map(({ to, Icon, title, body }) => (
              <Link key={to} to={to} className="group flex items-center gap-4 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-page)] p-5 transition-colors hover:border-[color-mix(in_srgb,var(--primary)_45%,var(--border))] hover:bg-[var(--bg-card)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]">
                <span className="grid size-11 shrink-0 place-items-center rounded-[var(--radius-sm)] bg-[var(--primary-light)] text-[var(--primary-ink)]"><Icon className="size-5" aria-hidden /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-[var(--text-main)]">{title}</span>
                  <span className="mt-0.5 block text-sm text-[var(--text-muted)]">{body}</span>
                </span>
                <ArrowRight className="size-5 shrink-0 text-[var(--text-faint)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--primary)]" aria-hidden />
              </Link>
            ))}
          </div>
          <h2 className="sr-only">Our commitments</h2>
          <ul className="mt-10 flex flex-wrap justify-center gap-2.5">
            {TRUST.map(({ Icon, label, detail }) => <TrustChip key={label} icon={<Icon className="size-4" aria-hidden />} label={label} detail={detail} />)}
          </ul>
        </div>
      </section>

      {/* Hospitals */}
      <section className="mx-auto max-w-7xl px-4 py-14 sm:py-20">
        <div className="relative isolate overflow-hidden rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--primary)_25%,var(--border))] bg-[var(--primary-light)] px-6 py-10 sm:px-10">
          <div aria-hidden className="absolute inset-y-0 right-0 -z-10 hidden w-1/2 sm:block bg-[radial-gradient(color-mix(in_srgb,var(--primary)_35%,transparent)_1.2px,transparent_1.4px)] bg-[length:18px_18px] [mask-image:linear-gradient(to_left,black,transparent)]" />
          <div className="flex flex-wrap items-center justify-between gap-6">
            <div className="flex max-w-2xl items-start gap-4">
              <BadgeCheck className="mt-1 size-8 shrink-0 text-[var(--primary-ink)]" aria-hidden />
              <div>
                <h2 className="text-2xl font-semibold tracking-tight text-[var(--primary-ink)]">Run a hospital, CHC or nursing home in J&amp;K?</h2>
                <p className="mt-2 text-[var(--primary-ink)] opacity-85">Joining is free. You are verified before patients see you, and you choose what is published.</p>
              </div>
            </div>
            <Link to="/register-hospital" className={btn('primary', 'lg')}>Register your facility <ArrowRight className="size-5" aria-hidden /></Link>
          </div>
        </div>
      </section>
    </>
  );
}

function TrustChip({ icon, label, detail }: { icon: ReactNode; label: string; detail: string }) {
  return (
    <li title={detail} className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--bg-page)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-main)]">
      <span className="text-[var(--primary)]">{icon}</span>{label}
      <span className="sr-only">: {detail}</span>
    </li>
  );
}
