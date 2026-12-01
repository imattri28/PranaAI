import { expect, test } from '@playwright/test';
import { DEMO_GMC, DEMO_PASSWORD, DEMO_PLATFORM_ADMIN } from './support';

test('platform operator is refused on Hospital & authority sign-in', async ({ page }) => {
  await page.goto('/sign-in');
  await page.fill('#email', DEMO_PLATFORM_ADMIN);
  await page.fill('#password', DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Platform operator accounts use the separate platform administration sign-in.')).toBeVisible();
});

test('platform operator without an authenticator is sent to enrol MFA', async ({ page }) => {
  await page.goto('/platform-admin/login');
  await page.fill('#email', DEMO_PLATFORM_ADMIN);
  await page.fill('#password', DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/account\/security/);
});

test('hospital admin is refused on the platform page and lands in the hospital portal from /sign-in', async ({ page }) => {
  await page.goto('/platform-admin/login');
  await page.fill('#email', DEMO_GMC.admin);
  await page.fill('#password', DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('This sign-in is for platform operators only')).toBeVisible();

  await page.goto('/sign-in');
  await page.fill('#email', DEMO_GMC.admin);
  await page.fill('#password', DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/hospital$/);
  await expect(page.getByText('Bed capacity by ward')).toBeVisible();
});
