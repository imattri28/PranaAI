import { expect, test } from '@playwright/test';
import { API, DEMO_GMC, demoHospitalId, signInStaffViaApi } from './support';

test('hospital admin publishes status only → public page shows no numbers → restored', async ({ browser, request }) => {
  const hospitalId = await demoHospitalId(request, DEMO_GMC.name);
  const ctx = await browser.newContext();
  const session = await signInStaffViaApi(ctx, DEMO_GMC.admin);
  const auth = { Authorization: `Bearer ${session.access_token}` };
  const original = (await (await ctx.request.get(`${API}/hospitals/${hospitalId}/publication`, { headers: auth })).json()).settings;
  try {
    const admin = await ctx.newPage();
    await admin.goto('/hospital/publishing');
    await expect(admin.getByRole('heading', { name: 'Public listing' })).toBeVisible();
    await admin.getByLabel(/Status only/).check();
    await admin.getByRole('button', { name: 'Save' }).click();
    await expect(admin.getByText('Saved — live now')).toBeVisible();

    const pub = await (await browser.newContext()).newPage();
    await pub.goto(`/hospitals/${hospitalId}`);
    await expect(pub.getByText('The hospital publishes status only, not numbers').first()).toBeVisible();
    await expect(pub.getByText(/\d+ reported available/)).toHaveCount(0);
    const api = await (await request.get(`${API}/hospitals/${hospitalId}/availability`)).json();
    expect(api.counts_published).toBe(false);
    expect(api.items.every((i: { available: number | null }) => i.available === null)).toBe(true);
  } finally {
    await ctx.request.put(`${API}/hospitals/${hospitalId}/publication`, { headers: auth, data: original });
    await ctx.close();
  }
});

test('an OpenStreetMap listing can be claimed: registration is prefilled', async ({ page, request }) => {
  const near = await (await request.post(`${API}/discover`, {
    data: { location: { lat: 32.7266, lon: 74.857 }, need_code: 'GENERAL_CONSULTATION', radius_km: 50 } })).json();
  const listing = (near.directory ?? [])[0];
  test.skip(!listing, 'no OpenStreetMap listings imported (python -m prana.cli import-osm-hospitals)');
  await page.goto(`/register-hospital?claim=${listing.id}`);
  await expect(page.getByText(`Claiming “${listing.name}”`)).toBeVisible();
  await expect(page.locator('input[name="hospital.name"]')).toHaveValue(listing.name);
});
