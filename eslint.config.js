import tseslint from 'typescript-eslint'
import vue from 'eslint-plugin-vue'

export default [
  { ignores: ['node_modules/**', 'docs/.vitepress/dist/**', 'docs/.vitepress/cache/**', 'docs/public/data/**', 'test-results/**', 'playwright-report/**', 'imports/**', '.timeline-state/**'] },
  ...tseslint.configs.recommended,
  ...vue.configs['flat/essential'],
  { files: ['**/*.vue'], languageOptions: { parserOptions: { parser: tseslint.parser } } },
]
