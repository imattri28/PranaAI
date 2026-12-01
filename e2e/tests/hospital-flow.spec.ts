import { expect, test } from '@playwright/test';
import { DEMO_GMC, demoHospitalId, signInPatientViaApi, signInStaffViaApi } from './support';

test('patient asks for a bed → hospital confirms and holds one → patient sees it → hold released', async ({ browser, request }) => {
  const hospitalId = await demoHospitalId(request, DEMO_GMC.name);

  // Patient sends a request with a bed-hold request.
  const patientCtx = await browser.newContext();
  const patient = await patientCtx.newPage();
  await signInPatientViaApi(patientCtx, 'Bed Hold Patient');
  await patient.goto(`/care/hospitals/${hospitalId}?request=1&need=CRITICAL_CARE`);
  await patient.check('input[name=bed_hold]');
  await patient.check('input[name=consent]');
  await patient.getByRole('button', { name: 'Send request' }).click();
  await expect(patient).toHaveURL(/\/care\/referrals\//);
  const reference = (await patient.getByText(/PR-[A-Z0-9]{6}/).first().innerText()).match(/PR-[A-Z0-9]{6}/)![0];

  // Hospital admin sees it with the intake details and confirms, holding a bed.
  const staffCtx = await browser.newContext();
  const staff = await staffCtx.newPage();
  await signInStaffViaApi(staffCtx, DEMO_GMC.admin);
  await staff.goto('/hospital/requests');
  const card = staff.locator('article', { hasText: reference });
  await expect(card).toContainText('Bed Hold Patient');
  await expect(card).toContainText('Bed hold requested');
  await expect(card).toContainText('OTP-verified');
  await card.getByRole('button', { name: /^Confirm/ }).click();
  const hold = staff.locator('#hold');
  await expect(hold).toBeVisible();
  const options = await hold.locator('option:not([disabled])').allInnerTexts();
  const free = options.findIndex((t) => /available/.test(t) && !/^Do not/.test(t));
  test.skip(free < 0, 'no bed type with free capacity in the demo data');
  await hold.selectOption({ label: options[free] });
  await staff.getByRole('button', { name: 'Confirm and hold the bed' }).click();
  await staff.getByRole('tab', { name: 'Active bed holds' }).click();
  const held = staff.locator('article', { hasText: reference });
  await expect(held).toContainText('held');

  // Patient sees the hold.
  await patient.reload();
  await expect(patient.getByText(/held for you/i).first()).toBeVisible();

  // Clean up: release so the demo counts return to where they were.
  await held.getByRole('button', { name: 'Patient arrived' }).click();
  await expect(staff.locator('article', { hasText: reference })).toHaveCount(0);
  await patientCtx.close();
  await staffCtx.close();
});

test('hospital staff cannot open another hospital\'s inbox or platform admin', async ({ browser, request }) => {
  const otherId = await demoHospitalId(request, 'Demo Super Speciality Hospital, Jammu');
  const ctx = await browser.newContext();
  const session = await signInStaffViaApi(ctx, DEMO_GMC.admin);
  const r = await ctx.request.get(`/api/v1/hospitals/${otherId}/referrals`,
    { headers: { Authorization: `Bearer ${session.access_token}` } });
  expect([403, 404]).toContain(r.status());
  const page = await ctx.newPage();
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/hospital/); // routed home, not into admin
  await ctx.close();
});
