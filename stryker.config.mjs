import { cpus } from 'node:os'

export default {
  packageManager: 'npm',
  testRunner: 'vitest',
  vitest: { configFile: 'vitest.mutation.config.ts' },
  mutate: [
    'src/timeline/**/*.ts',
    'scripts/timeline/**/*.ts',
    '!scripts/timeline/cli.ts',
    'docs/components/timeline/**/*.ts',
  ],
  coverageAnalysis: 'perTest',
  concurrency: Math.max(2, cpus().length - 2),
  reporters: ['json', 'html'],
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  htmlReporter: { fileName: 'reports/mutation/mutation.html' },
  // Do not ignore docs/ as a whole because docs/components/timeline/**/*.ts lives there.
  ignorePatterns: [
    '.stryker-tmp',
    'reports',
    'timeline-data',
    'test-results',
    'playwright-report',
    'imports',
    '.timeline-state',
    'docs/.vitepress/dist',
    'docs/.vitepress/cache',
    'docs/public/data',
    '.agent',
    '.agents',
    '.claude',
    '.codex-attachments',
  ],
  tempDirName: '.stryker-tmp',
  cleanTempDir: true,
  logLevel: 'off',
  fileLogLevel: 'off',
  // The sensor decides pass or fail from the surviving mutants, not from a score.
  thresholds: { high: 100, low: 100, break: null },
}
