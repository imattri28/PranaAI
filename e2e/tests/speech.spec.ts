import { expect, test } from '@playwright/test';
import { signInPatientViaApi, speechAvailable, waitForValue } from './support';

test('voice input: fake microphone → local Whisper → text and red-flag check', async ({ page, context, request }) => {
  test.skip(!(await speechAvailable(request)), 'speech service not running (docker compose up -d speech)');
  await signInPatientViaApi(context, 'Speech Patient');
  await page.goto('/care');
  await page.getByRole('button', { name: 'Speak your symptoms' }).click();
  await expect(page.getByText(/Recording \d+s/)).toBeVisible();
  await page.waitForTimeout(6500); // the fixture is ~5 s of speech
  await page.getByRole('button', { name: 'Stop recording' }).click();
  const text = await waitForValue(page, '#symptoms', (v) => v.length > 10);
  expect(text).toMatch(/fever/i);
  expect(text).toMatch(/breath/i);
  await expect(page.getByText('This may be an emergency')).toBeVisible();
});
