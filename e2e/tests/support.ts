import { expect, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';

export const API = '/api/v1';
export const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? 'Prana-Demo-2026!';
/** Seeded by `prana.cli seed-demo` (prana/demo/catalogue.py): each hospital's admin is <key>@prana.example. */
export const DEMO_GMC = { name: 'Tawi Institute of Medical Sciences', admin: 'tims@prana.example' };
export const DEMO_OTHER_JAMMU = 'Trikuta Heart & Vascular Institute';
export const DEMO_PLATFORM_ADMIN = 'ops@prana.example';

export function randomPhone(prefix = '9') {
  return prefix + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
}

/** Wait without page.waitForFunction: the app's CSP forbids the eval that waitForFunction needs. */
export async function waitForValue(page: Page, selector: string, predicate: (v: string) => boolean, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  let v = '';
  while (Date.now() < end) {
    v = await page.inputValue(selector);
    if (predicate(v)) return v;
    await page.waitForTimeout(500);
  }
  return v;
}

/**
 * Sign a new patient in through the API (development OTP echo). The session cookies land in the browser context, so
 * the app restores the session on its next load. Each call creates a separate refresh-token family.
 */
export async function signInPatientViaApi(context: BrowserContext, name = 'E2E Patient') {
  const req = context.request;
  const phone = randomPhone();
  const r = await req.post(`${API}/auth/otp/request`, { data: { phone } });
  expect(r.ok(), await r.text()).toBeTruthy();
  const { dev_code: code } = await r.json();
  expect(code, 'OTP_DEV_ECHO must be enabled on the stack under test').toMatch(/^\d{6}$/);
  const v = await req.post(`${API}/auth/otp/verify`, { data: { phone, code, full_name: name, accept_terms: true } });
  expect(v.ok(), await v.text()).toBeTruthy();
  return { phone: `+91${phone}`, session: await v.json() };
}

export async function signInStaffViaApi(context: BrowserContext, email: string, portal: 'organisation' | 'platform' = 'organisation') {
  const r = await context.request.post(`${API}/auth/login`, { data: { email, password: DEMO_PASSWORD, portal } });
  expect(r.ok(), await r.text()).toBeTruthy();
  return r.json();
}

export async function demoHospitalId(request: APIRequestContext, name: string) {
  const r = await request.get(`${API}/hospitals`, { params: { q: name, limit: 5 } });
  expect(r.ok()).toBeTruthy();
  const hit = (await r.json()).items.find((h: { name: string }) => h.name === name);
  expect(hit, `demo hospital "${name}" not found — run prana.cli seed-demo`).toBeTruthy();
  return hit.id as string;
}

export async function speechAvailable(request: APIRequestContext) {
  const r = await request.get(`${API}/speech/status`);
  return r.ok() && (await r.json()).available === true;
}

export async function triageModel(request: APIRequestContext) {
  return (await request.get(`${API}/triage/status`)).json() as Promise<{ provider: string; model_configured: boolean }>;
}

export async function offlineMapInstalled(request: APIRequestContext) {
  return (await request.head('/maps/jk.pmtiles')).ok();
}

/** Collect uncaught page errors; assert at the end of a test. */
export function trackPageErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}
