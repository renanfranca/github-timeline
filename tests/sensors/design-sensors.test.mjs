import { describe, expect, it } from 'vitest'

import { guideForRule } from '../../scripts/sensor-guides.mjs'
import { lintProbe } from './lint-probe.mjs'

const rulesFiredOn = lintProbe('src/timeline/__sensor-fixture__.ts')

describe('the timeline domain is fenced off from the outside world', () => {
  it('refuses an outer-layer import', async () => {
    const fired = await rulesFiredOn(
      "import { WithheldResource } from '../../scripts/timeline/visibility'\nexport const a = WithheldResource\n",
    )

    expect(fired).toContain('no-restricted-imports')
  })

  it('refuses a node builtin', async () => {
    const fired = await rulesFiredOn(
      "import { readFileSync } from 'node:fs'\nexport const a = readFileSync\n",
    )

    expect(fired).toContain('no-restricted-imports')
  })

  it('refuses impure globals', async () => {
    const fired = await rulesFiredOn(
      'export function a(): unknown {\n  console.log(process.env.HOME)\n  return fetch\n}\n',
    )

    expect(fired.filter((rule) => rule === 'no-restricted-globals')).toHaveLength(3)
  })

  it('refuses nondeterministic clocks, timers, and randomness', async () => {
    const fired = await rulesFiredOn(
      [
        "import { Temporal } from '@js-temporal/polyfill'",
        'export function a(): unknown {',
        '  setTimeout(() => undefined, 0)',
        '  return [Math.random(), Date.now(), new Date(), Temporal.Now.instant()]',
        '}',
        '',
      ].join('\n'),
    )

    expect(fired.filter((rule) => rule === 'no-restricted-syntax')).toHaveLength(5)
  })

  it('allows pure domain code including local sibling imports', async () => {
    const fired = await rulesFiredOn(
      "import { compareText } from './events'\nexport function order(a: string, b: string): number {\n  return compareText(a, b)\n}\n",
    )

    expect(fired).toEqual([])
  })
})

describe('the design findings are coached for this repository', () => {
  it('maps each design rule to its own guide', () => {
    expect(guideForRule('no-restricted-imports').name).toBe('boundary-violation')
    expect(guideForRule('no-restricted-globals').name).toBe('impure-domain')
    expect(guideForRule('no-restricted-syntax').name).toBe('nondeterministic-domain')
    expect(guideForRule('sensors/no-mocking-library').name).toBe('mocking-library')
  })

  it('references src/timeline instead of katacombs paths in boundary guidance', () => {
    const guide = guideForRule('no-restricted-imports').text

    expect(guide).toContain('src/timeline')
    expect(guide).not.toContain('src/ports')
  })
})

describe('production code is kept under the structural limits', () => {
  it.each([
    ['max-lines', 'export const row = 1\n'.repeat(151)],
    ['max-lines-per-function', `function go() {\n${'  step()\n'.repeat(24)}}\n`],
    ['max-statements', `function go() {\n${'  step();'.repeat(16)}\n}\n`],
    ['max-depth', 'if (a) {\n  if (b) {\n    if (c) go()\n  }\n}\n'],
    ['complexity', 'const pick = (a) => a || b || c || d || e || f\n'],
  ])('reports what goes past %s', async (rule, code) => {
    expect(await rulesFiredOn(code)).toContain(rule)
  })
})
