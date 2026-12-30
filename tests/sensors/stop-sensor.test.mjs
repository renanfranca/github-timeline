import { rmSync } from 'node:fs'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { lastSeen } from '../../scripts/sensor-liveness.mjs'
import { stopResponse } from '../../scripts/stop-response.mjs'
import { fireHook } from './sensor-harness.mjs'
import { turnProbe } from './turn-fixture.mjs'

const session = 'behavior-stop-probe'
const source = 'src/timeline/stop-probe.ts'
const spec = 'tests/behavior/stop-probe.test.ts'

const CAVE = `export function torchIsLit(turns: number): boolean {
  return turns < 5
}
`

const WEAK = `import { expect, it } from 'vitest'

import { torchIsLit } from '../../src/timeline/stop-probe'

it('answers something', () => {
  expect(torchIsLit(1)).toBe(true)
})
`

const probe = turnProbe({ session, source, spec })

function markerPath() {
  return path.resolve('reports/ledger', `${session}.behavior.json`)
}

function forget() {
  probe.uproot()
  rmSync(markerPath(), { force: true })
}

const failing = {
  passed: false,
  report: 'SENSOR behavior: FAIL (1 finding)',
  findings: [],
}

describe('what the Stop hook answers', () => {
  it('lets a clean turn end, carrying what it checked', () => {
    const clean = {
      passed: true,
      report: 'SENSOR behavior: PASS (0 findings)\n  3 files',
    }
    const answer = stopResponse(clean, true)

    expect(answer.continue).toBe(true)
    expect(answer.systemMessage).toContain('3 files')
  })

  it('keeps the header and the rule when the findings are long', () => {
    const long = {
      passed: false,
      report: `SENSOR behavior: FAIL (1 finding)\nsrc/timeline/a.ts:2:7 ERROR mutant-survived\n${'x'.repeat(9000)}`,
    }

    expect(stopResponse(long, true).reason).toContain('mutant-survived')
    expect(stopResponse(long, true).reason).toContain('truncated')
  })

  it('lets a turn end when the tier had nothing to look at', () => {
    const nothing = { passed: true, outcome: 'skip', report: 'SKIP (nothing in scope)' }

    expect(stopResponse(nothing, true).continue).toBe(true)
    expect(stopResponse(nothing, true).systemMessage).toContain('nothing in scope')
    expect(stopResponse(null, true)).toEqual({ continue: true })
  })

  it('blocks the first time it has something to say', () => {
    expect(stopResponse(failing, true)).toMatchObject({ decision: 'block' })
  })

  it('says it once more and then gets out of the way', () => {
    const answer = stopResponse(failing, false)

    expect(answer.continue).toBe(true)
    expect(answer.systemMessage).toContain('still has findings')
  })
})

describe('the Claude Code Stop hook against a real turn', () => {
  afterEach(forget)

  it('blocks when the turn left a mutant alive, and records completion', async () => {
    probe.plant(CAVE, WEAK)
    rmSync('reports/ledger/.last-stop', { force: true })

    const answer = await probe.stop()

    expect(answer.decision).toBe('block')
    expect(answer.reason).toContain('mutant-survived')
    expect(lastSeen('stop')).not.toBe(null)
  }, 120_000)

  it('holds the expensive tier back while the cheap one still has findings', async () => {
    probe.plant(`${CAVE}\nconst unused = 1\n`, WEAK)

    const answer = await probe.stop()

    expect(answer.reason).toContain('cheap-tier-first')
    expect(answer.reason).not.toContain('mutant-survived')
  }, 120_000)

  it('says nothing on stdout and explains on stderr under SENSORS=git', async () => {
    probe.plant(CAVE, WEAK)

    const { out, err, status } = await fireHook(
      'scripts/stop-sensor.mjs',
      { session_id: session, stop_hook_active: false },
      { SENSORS: 'git' },
    )

    expect(status).toBe(0)
    expect(out).toBe('')
    expect(err).toContain('SENSORS=git')
  })
})

describe('the Antigravity Stop hook against a real turn', () => {
  afterEach(forget)

  it('asks the loop to continue with strict protojson keys when a mutant survives', async () => {
    probe.plant(CAVE, WEAK)

    const answer = await probe.stopAntigravity()

    expect(answer).toEqual({
      decision: 'continue',
      reason: expect.stringContaining('mutant-survived'),
    })
  }, 120_000)

  it('allows stopping without extra keys when continuationActive is true', async () => {
    probe.plant(`${CAVE}\nconst unused = 1\n`, WEAK)

    const answer = await probe.stopAntigravity({ continuationActive: true })

    expect(answer).toEqual({ decision: 'allow' })
  }, 120_000)

  it('allows stopping immediately on USER_CANCELED without running Stryker', async () => {
    probe.plant(CAVE, WEAK)
    rmSync('reports/ledger/.last-stop', { force: true })

    const answer = await probe.stopAntigravity({ terminationReason: 'USER_CANCELED' })

    expect(answer).toEqual({ decision: 'allow' })
    expect(lastSeen('stop')).toBe(null)
  })

  it('allows stopping and explains on stderr under SENSORS=git', async () => {
    const { out, err, status } = await fireHook(
      '.agents/hooks/stop-sensor.mjs',
      { conversationId: session, terminationReason: 'NO_TOOL_CALL' },
      { SENSORS: 'git' },
    )

    expect(status).toBe(0)
    expect(JSON.parse(out)).toEqual({ decision: 'allow' })
    expect(err).toContain('SENSORS=git')
  })
})
