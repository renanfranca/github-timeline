import { availableParallelism } from 'node:os'
import { defineConfig, devices } from '@playwright/test'
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  // Half the cores, as by default, but at most ten: past that, pages that load the real projection contend for CPU.
  workers: Math.min(10, Math.max(1, Math.floor(availableParallelism() / 2))),
  use: {
    baseURL: 'http://127.0.0.1:4173/github-timeline/',
    actionTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // A test tagged for one screen runs only in that project.
    { name: 'desktop', grepInvert: /@mobile/, use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', grepInvert: /@desktop/, use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'npm run docs:preview -- --host 127.0.0.1 --port 4173',
    url: 'http://127.0.0.1:4173/github-timeline/',
    reuseExistingServer: false,
  },
})
