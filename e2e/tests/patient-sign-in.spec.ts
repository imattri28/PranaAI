import { expect, test } from '@playwright/test';
import { API, randomPhone, trackPageErrors } from './support';

test('phone code: development echo is labelled, new patient lands in Find Care', async ({ page }) => {
  const errors = trackPageErrors(page);
  await page.goto('/care/login');
  await page.fill('#phone', randomPhone());
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByText('Development mode: no SMS was sent')).toBeVisible();
  const code = (await page.getByText(/Your code is/).innerText()).match(/\d{6}/)![0];
  await page.fill('#code', code);
  await page.fill('#full_name', 'Phone E2E Patient');
  await page.check('input[name=accept_terms]');
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page).toHaveURL(/\/care$/);
  await expect(page.getByText('Verified by OTP')).toBeVisible();
  expect(errors).toEqual([]);
});

test('wrong code shows attempts left', async ({ page }) => {
  await page.goto('/care/login');
  await page.fill('#phone', randomPhone());
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByText(/Your code is/)).toBeVisible();
  await page.fill('#code', '000000');
  await page.fill('#full_name', 'Wrong Code');
  await page.check('input[name=accept_terms]');
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page.getByText(/Incorrect code\. 4 attempts left\./)).toBeVisible();
});

test('email code sign-in, and an email-only patient must give a phone for requests', async ({ page }) => {
  await page.goto('/care/login');
  await page.getByRole('tab', { name: 'Email' }).click();
  const email = `e2e-${Date.now()}@example.com`;
  await page.fill('#email', email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByText('Development mode: no email was sent')).toBeVisible();
  const code = (await page.getByText(/Your code is/).innerText()).match(/\d{6}/)![0];
  await page.fill('#code', code);
  await page.fill('#full_name', 'Email E2E Patient');
  await page.check('input[name=accept_terms]');
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page).toHaveURL(/\/care$/);
  await expect(page.getByText('Verified email')).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
});

test('Google button reflects configuration; unconfigured start explains itself', async ({ page, request }) => {
  const providers = await (await request.get(`${API}/auth/providers`)).json();
  await page.goto('/care/login');
  await expect(page.getByRole('tab', { name: 'Mobile' })).toBeVisible();
  if (providers.google) {
    await expect(page.getByRole('link', { name: 'Continue with Google' })).toBeVisible();
  } else {
    await expect(page.getByText('Continue with Google')).toHaveCount(0);
    await page.goto(`${API}/auth/oauth/google/start?return_to=/care`);
    await expect(page.getByText('Google sign-in is not set up on this server yet')).toBeVisible();
  }
});
