import path from 'node:path'

import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      vitepress: path.resolve(import.meta.dirname, 'tests/fakes/vitepress.ts'),
    },
  },
  test: {
    include: ['tests/behavior/**/*.test.ts', 'tests/sensors/**/*.test.mjs'],
    fileParallelism: false,
    testTimeout: 30_000,
    setupFiles: ['tests/sensors/yield-between-tests.mjs'],
  },
})
