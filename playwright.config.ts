import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4321';

export default defineConfig({
  testDir: './tests/e2e',
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    serviceWorkers: 'block'
  },
  webServer: {
    command: 'pnpm run build && pnpm preview --host 127.0.0.1 --port 4321 --strictPort --ignore-lock',
    env: { SITE_URL: baseURL, SITE_BASE: '/' },
    url: baseURL
  }
});
