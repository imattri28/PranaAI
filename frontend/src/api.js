// Same-origin: the Vite dev server and the production nginx both proxy /api and /ws to the backend.
// VITE_LEGACY_API_ORIGIN can point the legacy screens at a different backend if ever needed.
export const API = import.meta.env.VITE_LEGACY_API_ORIGIN || '';
export const WS_BASE = API ? API.replace(/^http/, 'ws') : `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}`;
export const KATRA = [32.9910, 74.9320];

export async function fetchJSON(url, opts = {}, timeout = 10000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      ...opts,
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(opts.headers || {})
      }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data?.error?.message || `HTTP ${res.status}`);
      err.payload = data;
      err.status = res.status;
      throw err;
    }
    return data;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Request timed out');
    throw e;
  } finally {
    clearTimeout(t);
  }
}

export function authHeaders(token) {
  const t = token || (typeof window !== 'undefined' ? localStorage.getItem('prana_token') : null);
  return t ? { Authorization: `Bearer ${t}` } : {};
}

export function getUserPos() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(KATRA);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve([p.coords.latitude, p.coords.longitude]),
      () => resolve(KATRA),
      { timeout: 4500 }
    );
  });
}
