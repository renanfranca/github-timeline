import { RuleTester } from 'eslint'
import { afterAll, describe, expect, it } from 'vitest'

import { inspect } from '../../scripts/edit-sensors.mjs'
import { noSensorSuppression } from '../../scripts/eslint-rules/no-sensor-suppression.mjs'
import { projectScratch } from './sensor-harness.mjs'

RuleTester.describe = describe
RuleTester.it = it

const ruleTester = new RuleTester()
const flagged = [{ messageId: 'suppressed' }]
const scratch = projectScratch('sensor-suppression')

afterAll(() => scratch.remove())

ruleTester.run('no-sensor-suppression', noSensorSuppression, {
  valid: [
    'const x = 1',
    '// The mutation sensor is what tells you the assertion is missing.\nconst x = 1',
    "const flag = '--ignore-gitleaks-allow'",
    '/* Stryker is the tool; this comment is about it, not aimed at it. */',
  ],
  invalid: [
    { code: '// Stryker disable next-line all\nconst x = 1', errors: flagged },
    { code: '// Stryker disable all\nconst x = 1', errors: flagged },
    {
      code: '/* stryker disable next-line ArithmeticOperator */\nconst x = 1',
      errors: flagged,
    },
    { code: 'const key = "abc"; // gitleaks:allow', errors: flagged },
    { code: '// jscpd:ignore-start\nconst x = 1', errors: flagged },
  ],
})

describe('no-sensor-suppression in Vue templates', () => {
  it('flags a suppression directive inside an HTML template comment', () => {
    const vueFile = scratch.file(
      'SuppressedTemplate.vue',
      '<template>\n  <!-- Stryker disable next-line all -->\n  <div />\n</template>\n',
    )
    const verdict = inspect([vueFile])

    expect(verdict.passed).toBe(false)
    expect(verdict.report).toContain('sensors/no-sensor-suppression')
  })
})
