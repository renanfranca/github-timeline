import { defineConfig, devices } from '@playwright/test'
export default defineConfig({
  testDir: './tests/e2e',
  use: { baseURL: 'http://127.0.0.1:4173/github-timeline/', actionTimeout: 5000, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'npm run docs:preview -- --host 127.0.0.1 --port 4173',
    url: 'http://127.0.0.1:4173/github-timeline/',
    reuseExistingServer: false,
  },
})
