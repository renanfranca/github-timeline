import tseslint from 'typescript-eslint'
import vue from 'eslint-plugin-vue'

const structuralRules = {
  'max-lines-per-function': ['error', { max: 40, skipBlankLines: true, skipComments: true }],
  'max-lines': ['error', { max: 200, skipBlankLines: true, skipComments: false }],
  complexity: ['error', 20],
  'max-params': ['error', 4],
  'max-depth': ['error', 4],
  'max-statements': ['error', 25],
}

const structuralRulesOff = Object.fromEntries(Object.keys(structuralRules).map((rule) => [rule, 'off']))

export default [
  { ignores: ['node_modules/**', 'docs/.vitepress/dist/**', 'docs/.vitepress/cache/**', 'docs/public/data/**', 'test-results/**', 'playwright-report/**', 'imports/**', '.timeline-state/**'] },
  ...tseslint.configs.recommended,
  ...vue.configs['flat/essential'],
  { files: ['**/*.vue'], languageOptions: { parserOptions: { parser: tseslint.parser } } },
  { files: ['**/*.{js,mjs,ts,vue}'], rules: structuralRules },
  { files: ['tests/**'], rules: { 'max-lines-per-function': 'off', 'max-statements': 'off' } },
  // markdown-it fixes the RenderRule signature (tokens, idx, options, env, self); this code does not choose it.
  { files: ['src/timeline/markdown.ts'], rules: { 'max-params': 'off' } },
  // Pending refactor list: files leave it as they are refactored and never join it.
  {
    files: [
      'scripts/timeline/context.ts',
      'scripts/timeline/synchronize.ts',
      'scripts/timeline/adapters/snapshot-store.ts',
      'scripts/timeline/normalize.ts',
    ],
    rules: structuralRulesOff,
  },
]
