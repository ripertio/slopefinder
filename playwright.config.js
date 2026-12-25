import { defineConfig } from '@playwright/test';

const PORT = 8123; // not 8000, so a development server can keep running

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: !!process.env.CI,
  timeout: 60_000, // the panorama is ray-cast in the page: a few seconds, longer on CI
  expect: { timeout: 30_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    browserName: 'chromium',
    viewport: { width: 390, height: 844 }, // mobile first, like the mockup
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    serviceWorkers: 'block', // its requests and caches would bypass the test data
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `python3 -m http.server ${PORT} --bind 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}/index.html`,
    stderr: 'ignore',
  },
});
