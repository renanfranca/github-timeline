import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { ESLint } from 'eslint'
import { afterAll } from 'vitest'

// Lints code under a real path, because the rules of the config depend on it.
export function lintProbe(file) {
  const fixture = path.resolve(file)
  const eslint = new ESLint()

  afterAll(() => rmSync(fixture, { force: true }))

  return async (code) => {
    writeFileSync(fixture, code)
    const [result] = await eslint.lintFiles([fixture])

    return result.messages.map((message) => message.ruleId)
  }
}
