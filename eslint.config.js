import tseslint from 'typescript-eslint'
import vue from 'eslint-plugin-vue'

import {
  boundaryImports,
  impureGlobals,
  nondeterminism,
} from './scripts/eslint-rules/design-sensors.mjs'
import { sensorRules } from './scripts/eslint-rules/index.mjs'
import { unusedVars } from './scripts/eslint-rules/unused-vars.mjs'

const structuralRules = {
  'max-lines-per-function': [
    'error',
    { max: 40, skipBlankLines: true, skipComments: true },
  ],
  'max-lines': ['error', { max: 200, skipBlankLines: true, skipComments: false }],
  complexity: ['error', 20],
  'max-params': ['error', 4],
  'max-depth': ['error', 4],
  'max-statements': ['error', 25],
}

const commentRules = {
  'sensors/no-commented-out-code': 'error',
  'sensors/no-stale-reference': 'error',
  'sensors/no-sensor-suppression': 'error',
  'no-warning-comments': [
    'error',
    { terms: ['todo', 'fixme', 'xxx', 'hack'], location: 'anywhere' },
  ],
}

export default [
  {
    ignores: [
      'node_modules/**',
      'docs/.vitepress/dist/**',
      'docs/.vitepress/cache/**',
      'docs/public/data/**',
      'test-results/**',
      'playwright-report/**',
      'imports/**',
      '.timeline-state/**',
      '.stryker-tmp/**',
      'reports/**',
      '!.claude/**',
      '!.agents/**',
    ],
  },
  ...tseslint.configs.recommended,
  ...vue.configs['flat/essential'],
  {
    files: ['**/*.vue'],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
    rules: {
      'vue/comment-directive': 'off',
      'vue/no-v-html': 'error',
    },
  },
  {
    files: ['**/*.{js,mjs,ts,vue}'],
    linterOptions: { noInlineConfig: true },
    plugins: { sensors: sensorRules },
    rules: {
      ...structuralRules,
      ...commentRules,
      '@typescript-eslint/no-unused-vars': unusedVars,
    },
  },
  {
    files: ['src/timeline/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', boundaryImports],
      'no-restricted-globals': ['error', ...impureGlobals],
      'no-restricted-syntax': ['error', ...nondeterminism],
    },
  },
  {
    files: ['tests/**'],
    rules: {
      'max-lines-per-function': 'off',
      'max-statements': 'off',
      'sensors/no-mocking-library': 'error',
    },
  },
  // markdown-it fixes the RenderRule signature (tokens, idx, options, env, self); this code does not choose it.
  { files: ['src/timeline/markdown.ts'], rules: { 'max-params': 'off' } },
  // TimelineEvent renders HTML only from renderMarkdown, which strips raw HTML, images, and unsafe links.
  { files: ['docs/components/TimelineEvent.vue'], rules: { 'vue/no-v-html': 'off' } },
]
