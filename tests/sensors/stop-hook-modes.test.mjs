import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { recordReview } from '../../scripts/design-ledger.mjs'
import { ledgerPath, record } from '../../scripts/session-ledger.mjs'
import { stopLogPath } from '../../scripts/stop-log.mjs'
import { endOfTurn, forget, session } from './end-of-turn.mjs'
import { fireHook } from './sensor-harness.mjs'
import { turnProbe } from './turn-fixture.mjs'

const source = 'src/timeline/design-probe.ts'

const spec = 'tests/behavior/design-probe.test.ts'

const probe = turnProbe({ session, source, spec })

const vueProbe = 'docs/components/DesignProbe.vue'

const TORCH = `export function torchIsLit(turns: number): boolean {
  return turns < 5
}
`

const PINNED = `import { expect, it } from 'vitest'

import { torchIsLit } from '../../src/timeline/design-probe'

it('is lit on the last turn before it burns out', () => {
  expect(torchIsLit(4)).toBe(true)
})

it('is out on the turn it burns out', () => {
  expect(torchIsLit(5)).toBe(false)
})
`

function clearProbe() {
  forget()
  probe.uproot()
  rmSync(path.resolve(vueProbe), { force: true })
  rmSync(ledgerPath(session), { force: true })
  rmSync(stopLogPath(session), { force: true })
}

describe('the Stop hooks against a turn the cheaper tiers cannot fault', () => {
  afterEach(clearProbe)

  it('asks Claude Code for the design review the tests cannot give it', async () => {
    probe.plant(TORCH, PINNED)

    const answer = await probe.stop()

    expect(answer.decision).toBe('block')
    expect(answer.reason).toContain('SENSOR design: DUE')
    expect(answer.reason).toContain(source)
  }, 120_000)

  it('asks Antigravity for the design review, then allows once recorded', async () => {
    probe.plant(TORCH, PINNED)

    const first = await probe.stopAntigravity()

    expect(Object.keys(first).sort()).toEqual(['decision', 'reason'])
    expect(first.decision).toBe('continue')
    expect(first.reason).toContain('SENSOR design: DUE')
    expect(readFileSync(stopLogPath(session), 'utf8')).toContain('SENSOR design: DUE')

    recordReview(session, { at: '2026-08-22T09:00:00.000Z', findings: 0 })
    const { out, err } = await fireHook('.agents/hooks/stop-sensor.mjs', {
      conversationId: session,
      continuationActive: false,
      terminationReason: 'NO_TOOL_CALL',
    })

    expect(JSON.parse(out)).toEqual({ decision: 'allow' })
    expect(err).toContain('design: reviewed at')
    expect(readFileSync(stopLogPath(session), 'utf8')).toContain('design: reviewed at')
  }, 120_000)

  it('asks Antigravity to review a changed Vue component skipped by Stryker', async () => {
    writeFileSync(
      path.resolve(vueProbe),
      '<script setup lang="ts">\nconst label = "ok"\n</script>\n<template><p>{{ label }}</p></template>\n',
    )
    record(session, [vueProbe])

    const answer = await probe.stopAntigravity()

    expect(Object.keys(answer).sort()).toEqual(['decision', 'reason'])
    expect(answer.decision).toBe('continue')
    expect(answer.reason).toContain('SENSOR design: DUE')
    expect(answer.reason).toContain(vueProbe)
  }, 120_000)
})

const BACKTICKED = /`([\w./-]+\.(?:md|mjs|json))`/g

// The block message is the only sensor output that tells the agent where to go.
describe('every path the block message names', () => {
  const reason = endOfTurn().reason

  afterEach(forget)

  it.each([...reason.matchAll(BACKTICKED)].map(([, file]) => file))(
    'exists: %s',
    (file) => {
      expect(existsSync(path.resolve(file))).toBe(true)
    },
  )

  it('names at least one, so a reworded message cannot make this vacuous', () => {
    expect([...reason.matchAll(BACKTICKED)].length).toBeGreaterThan(0)
  })
})
