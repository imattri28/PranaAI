import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { useDocumentTitle } from '@/lib/hooks';
import { btn } from './_parts/content';

export default function NotFound() {
  useDocumentTitle('Page not found');
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center px-4 py-20 text-center">
      <Compass className="size-10 text-[var(--text-faint)]" aria-hidden />
      <p className="mt-4 text-sm font-semibold text-[var(--primary)]">404</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--text-main)]">We could not find that page</h1>
      <p className="mt-2 text-[var(--text-muted)]">The link may be out of date, or the page may have moved.</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Link to="/" className={btn('primary')}>Go to home</Link>
        <Link to="/care" className={btn('secondary')}>Find care</Link>
        <Link to="/network" className={btn('ghost')}>Hospital network</Link>
      </div>
      <p className="mt-8 text-sm text-[var(--text-muted)]">In a medical emergency, call <a href="tel:112" className="font-semibold text-[var(--critical-ink)] underline">112</a> or <a href="tel:108" className="font-semibold text-[var(--critical-ink)] underline">108</a>.</p>
    </div>
  );
}
