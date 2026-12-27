// The per-edit tier's config: eslint.config.js plus the red-green relaxation.
import baseConfig from './eslint.config.js'
import { unusedVarsInLoop } from './scripts/eslint-rules/unused-vars.mjs'

export default [
  ...baseConfig,
  {
    files: ['**/*.{js,mjs,ts,vue}'],
    rules: { '@typescript-eslint/no-unused-vars': unusedVarsInLoop },
  },
]
