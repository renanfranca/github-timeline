import { defineConfig } from 'eslint/config'
import importPlugin from 'eslint-plugin-import'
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

const typeSafetyRules = {
  '@typescript-eslint/no-explicit-any': 'error',
  '@typescript-eslint/prefer-as-const': 'error',
  '@typescript-eslint/explicit-function-return-type': 'error',
  '@typescript-eslint/no-unsafe-assignment': 'error',
  '@typescript-eslint/no-unsafe-return': 'error',
  '@typescript-eslint/no-unsafe-call': 'error',
  '@typescript-eslint/no-unsafe-member-access': 'error',
  '@typescript-eslint/no-unused-vars': unusedVars,
}

const typedCollectorFiles = [
  'scripts/timeline/acquire-events.ts',
  'scripts/timeline/acquire-search.ts',
  'scripts/timeline/acquisition-lane.ts',
  'scripts/timeline/acquisition.ts',
  'scripts/timeline/action-hashes.ts',
  'scripts/timeline/adapters/gharchive.ts',
  'scripts/timeline/adapters/github-lane.ts',
  'scripts/timeline/adapters/github-response.ts',
  'scripts/timeline/adapters/github-rest.ts',
  'scripts/timeline/adapters/github-scope.ts',
  'scripts/timeline/adapters/json-values.ts',
  'scripts/timeline/adapters/public-files.ts',
  'scripts/timeline/adapters/snapshot-captures.ts',
  'scripts/timeline/adapters/snapshot-context.ts',
  'scripts/timeline/adapters/snapshot-coverage.ts',
  'scripts/timeline/adapters/snapshot-exclusions.ts',
  'scripts/timeline/adapters/snapshot-lock.ts',
  'scripts/timeline/adapters/snapshot-months.ts',
  'scripts/timeline/adapters/snapshot-project.ts',
  'scripts/timeline/adapters/snapshot-schema.ts',
  'scripts/timeline/adapters/snapshot-storage.ts',
  'scripts/timeline/adapters/snapshot-store.ts',
  'scripts/timeline/adapters/snapshot-update.ts',
  'scripts/timeline/adapters/source-capture.ts',
  'scripts/timeline/adapters/source-json.ts',
  'scripts/timeline/adapters/source-store.ts',
  'scripts/timeline/adapters/stored-files.ts',
  'scripts/timeline/analysis-export.ts',
  'scripts/timeline/analysis-keys.ts',
  'scripts/timeline/commit-record.ts',
  'scripts/timeline/context-capture.ts',
  'scripts/timeline/context-index.ts',
  'scripts/timeline/context-outcomes.ts',
  'scripts/timeline/context-plan.ts',
  'scripts/timeline/context-records.ts',
  'scripts/timeline/context.ts',
  'scripts/timeline/day-outcomes.ts',
  'scripts/timeline/day-progress.ts',
  'scripts/timeline/event-candidate.ts',
  'scripts/timeline/event-detail.ts',
  'scripts/timeline/evidence.ts',
  'scripts/timeline/feed-items.ts',
  'scripts/timeline/inline-context.ts',
  'scripts/timeline/known-events.ts',
  'scripts/timeline/lane-runner.ts',
  'scripts/timeline/normalize-event-handlers.ts',
  'scripts/timeline/normalize-feedback.ts',
  'scripts/timeline/normalize-primitives.ts',
  'scripts/timeline/normalize-push.ts',
  'scripts/timeline/normalize-search.ts',
  'scripts/timeline/normalize-work-items.ts',
  'scripts/timeline/normalize.ts',
  'scripts/timeline/push-comparison.ts',
  'scripts/timeline/repository-cards.ts',
  'scripts/timeline/repository-identity.ts',
  'scripts/timeline/search-hits.ts',
  'scripts/timeline/search-query.ts',
  'scripts/timeline/search-repository.ts',
  'scripts/timeline/subject-account.ts',
  'scripts/timeline/synchronize.ts',
  'scripts/timeline/visibility.ts',
]

export default defineConfig([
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
      'no-void': 'error',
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
    files: ['src/timeline/**/*.ts', 'docs/**/*.ts', ...typedCollectorFiles],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { import: importPlugin },
    rules: {
      ...typeSafetyRules,
      'consistent-return': 'error',
      'no-unused-expressions': [
        'error',
        { allowShortCircuit: false, allowTernary: false },
      ],
      'no-void': 'error',
      'import/order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', 'parent', 'sibling', 'index'],
          'newlines-between': 'always',
        },
      ],
      'import/no-default-export': 'error',
      'no-unused-vars': 'off',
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
  // TimelineEventDetail renders HTML only from renderMarkdown, which strips raw HTML, images, and unsafe links.
  {
    files: ['docs/components/TimelineEventDetail.vue'],
    rules: { 'vue/no-v-html': 'off' },
  },
  // VitePress requires default exports for its site config and theme entrypoint.
  {
    files: ['docs/.vitepress/config.ts', 'docs/.vitepress/theme/index.ts'],
    rules: { 'import/no-default-export': 'off' },
  },
])
