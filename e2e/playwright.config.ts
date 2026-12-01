import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * Runs against an already running stack (default http://localhost:3000). The stack must be in development mode with
 * OTP_DEV_ECHO=true and the synthetic demo data seeded (python -m prana.cli seed-demo). See e2e/README.md.
 *
 * E2E_BROWSER_CHANNEL=msedge uses an installed Microsoft Edge instead of Playwright's Chromium (handy on Windows).
 */
const speechFixture = path.resolve(__dirname, 'fixtures', 'speech-en.wav').split(path.sep).join('/');

export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1, // one stack, shared demo data: keep runs deterministic
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1280, height: 900 },
    permissions: ['geolocation', 'microphone'],
    geolocation: { latitude: 32.7266, longitude: 74.857 }, // Jammu
  },
  projects: [{
    name: 'chromium',
    use: {
      ...devices['Desktop Chrome'],
      viewport: { width: 1280, height: 900 },
      channel: process.env.E2E_BROWSER_CHANNEL || undefined,
      launchOptions: {
        // A fake microphone that "says" the fixture, so voice input is tested end to end.
        args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
          `--use-file-for-fake-audio-capture=${speechFixture}%noloop`],
      },
    },
  }],
});
