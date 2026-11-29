import { expect, test } from '@playwright/test';
import { trackPageErrors } from './support';

test('public header: one Find care entry, SOS shortcut, Hospital & authority sign-in, no operator link', async ({ page }) => {
  const errors = trackPageErrors(page);
  await page.goto('/');
  const header = page.locator('header').first();
  await expect(header).toContainText('Find care');
  await expect(header).toContainText('Hospital & authority sign in');
  await expect(header.getByRole('link', { name: /SOS|Emergency/ })).toBeVisible();
  await expect(header).not.toContainText(/staff sign in/i);
  await expect(page.locator('a[href*="platform-admin"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('/emergency leads into Find Care and shows call buttons before any sign-in', async ({ page }) => {
  await page.goto('/emergency');
  await expect(page).toHaveURL(/\/care\/login/);
  await expect(page.getByText('Emergency? Call first')).toBeVisible();
  for (const n of ['112', '108', '14416']) await expect(page.locator(`main a[href="tel:${n}"]`).first()).toBeVisible();
});

test('old /login redirects to Hospital & authority sign-in; operator page is separate', async ({ page }) => {
  await page.goto('/login');
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hospital & authority sign in');
  await page.goto('/platform-admin/login');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Platform administration');
});

test('protected portals send signed-out visitors to the right sign-in page', async ({ page }) => {
  await page.goto('/hospital');
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/platform-admin\/login$/);
  await page.goto('/care');
  await expect(page).toHaveURL(/\/care\/login$/);
});
