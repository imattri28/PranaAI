/**
 * Typed client for the Prana AI v1 API.
 *
 * - Access token lives in memory only (never localStorage).
 * - Refresh token is an HttpOnly cookie; refresh requires the double-submit CSRF header.
 * - On 401 the client refreshes once and retries the request.
 */

export const API_BASE = '/api/v1';

export class ApiError extends Error {
  status: number;
  code: string;
  details: Record<string, unknown>;
  requestId?: string;

  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}, requestId?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }

  /** Field-level validation messages keyed by field name, when the API provides them. */
  get fieldErrors(): Record<string, string> {
    const out: Record<string, string> = { ...((this.details?.fields ?? {}) as Record<string, string>) };
    const errors = (this.details?.errors ?? []) as { loc?: (string | number)[]; msg?: string }[];
    for (const e of errors) {
      const field = e.loc?.filter((p) => typeof p === 'string' && p !== 'body').pop();
      if (field && e.msg && !out[field as string]) out[field as string] = e.msg.replace(/^Value error, /, '');
    }
    return out;
  }
}

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
let onSessionLost: (() => void) | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken() {
  return accessToken;
}

export function onSessionExpired(cb: () => void) {
  onSessionLost = cb;
}

function readCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
}

export function csrfHeader(): Record<string, string> {
  const t = readCookie('prana_csrf');
  return t ? { 'X-Prana-CSRF': t } : {};
}

async function parse(res: Response): Promise<unknown> {
  if (res.status === 204) return null;
  const type = res.headers.get('content-type') || '';
  if (type.includes('application/json')) return res.json();
  return res.text();
}

export async function refreshSession(): Promise<boolean> {
  if (!readCookie('prana_csrf')) return false;
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const res = await fetch(`${API_BASE}/auth/refresh`, {
          method: 'POST', credentials: 'include', headers: csrfHeader(),
        });
        if (!res.ok) {
          setAccessToken(null);
          return false;
        }
        const body = (await res.json()) as { access_token: string };
        setAccessToken(body.access_token);
        sessionListeners.forEach((l) => l(body));
        return true;
      } catch {
        return false;
      } finally {
        setTimeout(() => { refreshing = null; }, 0);
      }
    })();
  }
  return refreshing;
}

type SessionListener = (session: unknown) => void;
const sessionListeners = new Set<SessionListener>();
export function onSessionRefreshed(l: SessionListener) {
  sessionListeners.add(l);
  return () => sessionListeners.delete(l);
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  form?: FormData;
  /** Binary body sent as-is (its Content-Type comes from `headers`), e.g. a voice recording. */
  raw?: Blob;
  headers?: Record<string, string>;
  auth?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Return the successful response body as a Blob (e.g. audio) instead of parsing it. Errors still parse. */
  blob?: boolean;
}

export async function api<T = unknown>(path: string, opts: RequestOptions = {}, retry = true): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(opts.headers || {}) };
  if (opts.body !== undefined && !opts.raw) headers['Content-Type'] = 'application/json';
  if (opts.auth !== false && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15000);
  opts.signal?.addEventListener('abort', () => ctrl.abort());
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: opts.method || (opts.body !== undefined || opts.form || opts.raw ? 'POST' : 'GET'),
      headers,
      body: opts.raw ?? opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
      credentials: 'include',
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    if ((e as Error).name === 'AbortError') throw new ApiError(0, 'TIMEOUT', 'The request timed out. Check your connection.');
    throw new ApiError(0, 'NETWORK', 'Cannot reach Prana AI. Check your internet connection.');
  }
  clearTimeout(timer);
  if (res.status === 401 && retry && opts.auth !== false && path !== '/auth/refresh') {
    if (await refreshSession()) return api<T>(path, opts, false);
    onSessionLost?.();
  }
  if (res.ok && opts.blob) return (await res.blob()) as T;
  const data = (await parse(res)) as any;
  if (!res.ok) {
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code || `HTTP_${res.status}`, e.message || 'Something went wrong. Please try again.',
      e.details || {}, e.request_id);
  }
  return data as T;
}

export const get = <T,>(path: string, opts?: RequestOptions) => api<T>(path, { ...opts, method: 'GET' });
export const post = <T,>(path: string, body?: unknown, opts?: RequestOptions) =>
  api<T>(path, { ...opts, method: 'POST', body: body ?? {} });
export const put = <T,>(path: string, body: unknown, opts?: RequestOptions) => api<T>(path, { ...opts, method: 'PUT', body });
export const patch = <T,>(path: string, body: unknown, opts?: RequestOptions) => api<T>(path, { ...opts, method: 'PATCH', body });
export const del = <T,>(path: string, opts?: RequestOptions) => api<T>(path, { ...opts, method: 'DELETE' });

/** Build a query string, skipping empty values. */
export function qs(params: Record<string, string | number | boolean | undefined | null | string[]>) {
  const u = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v === undefined || v === null || v === '') return;
    if (Array.isArray(v)) v.forEach((x) => u.append(k, x));
    else u.set(k, String(v));
  });
  const s = u.toString();
  return s ? `?${s}` : '';
}

/** Open the authenticated SSE stream. Returns a disposer. */
export async function openStream(onEvent: (topic: string, data: any) => void): Promise<() => void> {
  let closed = false;
  let source: EventSource | null = null;
  const connect = async () => {
    if (closed) return;
    try {
      const { ticket } = await post<{ ticket: string }>('/realtime/ticket');
      source = new EventSource(`${API_BASE}/realtime/stream?ticket=${encodeURIComponent(ticket)}`);
      const handler = (ev: MessageEvent) => {
        try { onEvent((ev as any).type, JSON.parse(ev.data)); } catch { /* ignore malformed */ }
      };
      ['resource.updated', 'service.updated', 'schedule.updated', 'referral.updated', 'notification.created',
        'resource.stale', 'hospital.verification_changed'].forEach((t) => source!.addEventListener(t, handler));
      source.onerror = () => {
        source?.close();
        // Tickets are single-use and short-lived: fetch a new one before reconnecting.
        if (!closed) setTimeout(connect, 5000);
      };
    } catch {
      if (!closed) setTimeout(connect, 10000);
    }
  };
  await connect();
  return () => { closed = true; source?.close(); };
}
