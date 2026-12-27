import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  test: {
    include: ['tests/behavior/**/*.test.ts', 'tests/sensors/**/*.test.mjs'],
    fileParallelism: false,
    testTimeout: 30_000,
  },
})
