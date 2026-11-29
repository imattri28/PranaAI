import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, qs, setAccessToken } from './api';

afterEach(() => { vi.restoreAllMocks(); setAccessToken(null); });

describe('api client', () => {
  it('builds query strings without empty values', () => {
    expect(qs({ a: 1, b: '', c: undefined, d: ['x', 'y'], e: false })).toBe('?a=1&d=x&d=y&e=false');
    expect(qs({})).toBe('');
  });

  it('sends the bearer token and parses JSON', async () => {
    setAccessToken('tok');
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }));
    await expect(api('/me')).resolves.toEqual({ ok: true });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('/api/v1/me');
    expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });

  it('maps the error envelope to ApiError', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      error: { code: 'RESOURCE_CONSTRAINT', message: 'Counts are inconsistent', details: { fields: { total_capacity: 'too small' } }, request_id: 'r1' },
    }), { status: 422, headers: { 'content-type': 'application/json' } }));
    const err = (await api('/x', { auth: false }).catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('RESOURCE_CONSTRAINT');
    expect(err.fieldErrors.total_capacity).toBe('too small');
    expect(err.requestId).toBe('r1');
  });

  it('reports network failures in plain language', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    const err = (await api('/x', { auth: false }).catch((e: unknown) => e)) as ApiError;
    expect(err.code).toBe('NETWORK');
  });
});
