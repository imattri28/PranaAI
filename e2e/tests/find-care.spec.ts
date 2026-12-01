import { expect, test } from '@playwright/test';
import { offlineMapInstalled, signInPatientViaApi, trackPageErrors, triageModel } from './support';

test('care mode: Hinglish routine intake → assessment, hospitals, map', async ({ page, context, request }) => {
  const errors = trackPageErrors(page);
  await signInPatientViaApi(context, 'Care Mode Patient');
  const tiles: string[] = [];
  page.on('request', (r) => { if (r.url().includes('tile.openstreetmap.org')) tiles.push(r.url()); });
  await page.goto('/care');
  await expect(page.getByRole('tab', { name: 'I need care' })).toHaveAttribute('aria-selected', 'true');
  await page.fill('#symptoms', 'papa ko do din se tez bukhar hai aur khansi bhi hai');
  await expect(page.getByText('This may be an emergency')).toHaveCount(0);
  await page.getByRole('button', { name: 'Use my current location' }).click();
  await page.getByRole('button', { name: 'Allow and use my location' }).click();
  await expect(page.getByText('Searching from')).toBeVisible();
  await page.getByRole('button', { name: 'Check symptoms and find hospitals' }).click();

  await expect(page).toHaveURL(/\/care\/results/, { timeout: 60_000 });
  await expect(page.getByText('What we understood')).toBeVisible();
  const main = page.locator('main');
  await expect(main).toContainText(/you told us/i);
  await expect(main).toContainText(/safety rules/i);
  await expect(main).toContainText(/Routine care/);
  // Either the model summary (labelled AI-generated) or an honest note that only the rules were used.
  const model = await triageModel(request);
  await expect(main).toContainText(model.provider === 'rules' ? /only the safety rules were used/
    : /AI-generated|only the safety rules were used/);
  await expect(main).toContainText(/on Prana AI with reported availability/);
  await expect(page.locator('.leaflet-container')).toBeVisible();

  // Route to the first hospital.
  await page.getByRole('button', { name: 'Route' }).first().click();
  // The map's own route label (unique on the page); without OSRM it honestly says routing is unavailable.
  await expect(page.getByText(/\((road route, hill-adjusted estimate|straight-line estimate — road routing unavailable)\)/))
    .toBeVisible();
  await expect(page.locator('path.leaflet-interactive').first()).toBeAttached();
  if (await offlineMapInstalled(request)) expect(tiles, 'offline basemap should avoid external tiles').toEqual([]);
  expect(errors).toEqual([]);
});

test('emergency mode: call buttons first, location at once, nearest emergency care', async ({ page, context }) => {
  await signInPatientViaApi(context, 'Emergency Mode Patient');
  await page.goto('/care?mode=emergency');
  await expect(page.getByRole('tab', { name: /Emergency/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('main a[href="tel:108"]').first()).toBeVisible();
  await expect(page.getByText('Your current location')).toBeVisible(); // asked immediately, no extra step
  await page.fill('#symptoms', 'my father collapsed and is not responding');
  await expect(page.getByText('This may be an emergency')).toBeVisible(); // red flag while typing
  await page.getByRole('button', { name: 'Find nearest emergency care' }).click();
  await expect(page).toHaveURL(/mode=emergency/);
  await expect(page.getByRole('heading', { name: 'Nearest emergency care' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('link', { name: 'Alert hospital & ask for a bed' }).first()).toBeVisible();
});

test('a description is required in care mode but optional in emergency mode', async ({ page, context }) => {
  await signInPatientViaApi(context, 'Validation Patient');
  await page.goto('/care');
  await page.getByRole('button', { name: 'Check symptoms and find hospitals' }).click();
  await expect(page.getByText('Describe what is happening, or tap one of the options')).toBeVisible();
  await page.getByRole('tab', { name: /Emergency/ }).click();
  await expect(page.getByRole('heading', { name: /What is happening\?.*optional/ })).toBeVisible();
});
