import { expect, test } from '@playwright/test';
import { DEMO_GMC, demoHospitalId, randomPhone, signInPatientViaApi, signInStaffViaApi } from './support';

test('OPD visit: patient asks → hospital confirms with a token → patient sees it in My records', async ({ browser, request }) => {
  const hospitalId = await demoHospitalId(request, DEMO_GMC.name);
  const pctx = await browser.newContext();
  const patient = await pctx.newPage();
  await signInPatientViaApi(pctx, 'Visit Patient');
  await patient.goto(`/care/hospitals/${hospitalId}`);
  await patient.getByRole('heading', { name: 'Book an OPD visit' }).scrollIntoViewIfNeeded();
  await patient.fill('#visit-reason', 'blood pressure follow-up');
  await patient.getByLabel(/for this visit/).check();
  await patient.getByRole('button', { name: 'Request visit' }).click();
  await expect(patient).toHaveURL(/\/care\/records/);
  const row = patient.locator('li', { hasText: DEMO_GMC.name }).first();
  await expect(row).toContainText('Waiting for the hospital');
  const reference = (await row.innerText()).match(/AP-[A-Z0-9]{6}/)![0];

  const sctx = await browser.newContext();
  const staff = await sctx.newPage();
  await signInStaffViaApi(sctx, DEMO_GMC.admin);
  await staff.goto('/hospital/appointments');
  const req = staff.locator('li', { hasText: reference });
  await req.getByRole('button', { name: 'Confirm' }).click();
  await staff.fill('#appt-time', '10:30');
  await staff.getByRole('button', { name: 'Confirm and give a token' }).click();
  await expect(staff.locator('li', { hasText: reference }).first()).toContainText('Confirmed');

  await patient.reload();
  const confirmed = patient.locator('li', { hasText: reference });
  await expect(confirmed).toContainText('Confirmed');
  await expect(confirmed).toContainText(/Token \d+/);
  await expect(confirmed).toContainText('10:30');
  // Clean up: the patient cancels.
  await confirmed.getByRole('button', { name: 'Cancel visit' }).click();
  await expect(patient.locator('li', { hasText: reference })).toContainText('Cancelled');
  await pctx.close();
  await sctx.close();
});

test('family contacts: add in profile, offered on urgent requests', async ({ page, context, request }) => {
  const hospitalId = await demoHospitalId(request, DEMO_GMC.name);
  await signInPatientViaApi(context, 'Family Patient');
  await page.goto('/care/profile');
  await page.fill('#fam-name', 'Brother');
  await page.fill('#fam-phone', randomPhone());
  await page.fill('#fam-rel', 'brother');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByText(/Brother \(brother\)/)).toBeVisible();
  await page.goto(`/care/hospitals/${hospitalId}?request=1&urgency=EMERGENCY`);
  await expect(page.getByText('Text my family contacts')).toBeVisible();
});
