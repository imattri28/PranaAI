import { isRouteErrorResponse, Link, useRouteError } from 'react-router-dom';

export function RouteError() {
  const err = useRouteError();
  const status = isRouteErrorResponse(err) ? err.status : null;
  const isChunk = err instanceof Error && /dynamically imported module|Loading chunk/i.test(err.message);
  return (
    <div className="grid min-h-screen place-items-center bg-[var(--bg-page)] p-6 text-center">
      <div className="max-w-md space-y-3">
        <p className="text-sm font-semibold text-[var(--primary)]">{status ?? 'Error'}</p>
        <h1 className="text-2xl font-semibold text-[var(--text-main)]">
          {isChunk ? 'A new version of Prana AI is available' : 'Something went wrong'}
        </h1>
        <p className="text-sm text-[var(--text-muted)]">
          {isChunk ? 'Reload the page to continue.' : 'The page could not be displayed. In an emergency, call 112 or 108 now.'}
        </p>
        <div className="flex justify-center gap-2">
          <button onClick={() => window.location.reload()} className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-white">Reload</button>
          <Link to="/" className="rounded-md border border-[var(--border)] px-4 py-2 text-sm">Home</Link>
        </div>
      </div>
    </div>
  );
}
