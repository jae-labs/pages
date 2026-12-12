import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4321';
const webkitSmoke = process.env.PLAYWRIGHT_WEBKIT_SMOKE === 'true';

export default defineConfig({
  testDir: './tests/e2e',
  retries: 0,
  use: {
    baseURL,
    serviceWorkers: 'block',
    trace: 'retain-on-failure'
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    ...(webkitSmoke ? [{
      name: 'webkit-smoke',
      grep: /@keyboard-smoke/,
      use: { ...devices['Desktop Safari'] }
    }] : [])
  ],
  webServer: {
    command: 'pnpm run build && pnpm preview --host 127.0.0.1 --port 4321 --strictPort --ignore-lock',
    env: { SITE_URL: baseURL, SITE_BASE: '/' },
    url: baseURL
  }
});
