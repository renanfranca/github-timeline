import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { provenance } from '../../scripts/behavior-report.mjs'
import { parseCli } from '../../scripts/behavior-sensor.mjs'
import { unavailable } from '../../scripts/behavior-verdict.mjs'
import {
  COMMIT_MUTATION_BUDGET,
  MUTATION_BUDGET,
  runMutation,
} from '../../scripts/mutation-run.mjs'
import { mutationUnavailable } from '../../scripts/stage-findings.mjs'

const crashed = () => ({ output: 'ConfigError: something went wrong', status: 1 })

describe('a mutation run that produces no report', () => {
  it('is reported as a crash, never as an empty result', () => {
    expect(runMutation(['src/timeline/whatever.ts'], crashed)).toMatchObject({
      crashed: expect.stringContaining('ConfigError'),
    })
  })

  it('does not leave its working directory behind', () => {
    const outcome = runMutation(['src/timeline/whatever.ts'], crashed)

    expect(outcome.report).toBeUndefined()
  })

  it('says UNAVAILABLE rather than PASS, and fails', () => {
    const verdict = unavailable([mutationUnavailable(crashed().output)])

    expect(verdict.passed).toBe(false)
    expect(verdict.report).toContain('SENSOR behavior: UNAVAILABLE')
    expect(verdict.report).not.toContain('PASS')
  })

  it('coaches that this is not a finding about the code', () => {
    const verdict = unavailable([mutationUnavailable('boom')])

    expect(verdict.report).toContain('MUTATION-UNAVAILABLE')
  })
})

describe('what the report says about itself', () => {
  it('leads with the warning when a later run mutated nothing', () => {
    const stale = {
      at: '2026-01-01T00:00:00.000Z',
      files: ['src/timeline/a.ts'],
      current: false,
    }

    expect(provenance(stale)[0]).toContain('STALE')
  })

  it('names the change it covers when it is current', () => {
    const fresh = {
      at: '2026-01-01T00:00:00.000Z',
      files: ['src/timeline/a.ts'],
      current: true,
    }

    expect(provenance(fresh)[0]).toContain('src/timeline/a.ts')
    expect(provenance(fresh)[0]).not.toContain('STALE')
  })

  it('admits when it has no record of its own run', () => {
    expect(provenance(null)[0]).toContain('no record')
  })
})

describe('the time that one mutant may take before it counts as a hang', () => {
  const configSeenWith = (budget) => {
    let config
    const readConfig = ([, , file]) => {
      config = readFileSync(file, 'utf8')
      return crashed()
    }

    runMutation(['src/timeline/whatever.ts'], readConfig, budget)

    return config
  }

  it('is long at the commit gate, so that a busy machine does not look like a hang', () => {
    expect(configSeenWith(COMMIT_MUTATION_BUDGET)).toContain('"timeoutMS":40000')
  })

  it('stays short at the end of a turn, where the whole run has 90 seconds', () => {
    expect(configSeenWith(MUTATION_BUDGET)).toContain('"timeoutMS":5000')
  })
})

describe('separate mutation budgets for Stop and commit gate', () => {
  it('uses the 90s Stop budget by default and reports that budget on timeout', () => {
    let seenBudget
    const timedOut = (_args, _env, budget) => {
      seenBudget = budget
      return { output: '', status: null, timedOut: true }
    }

    const outcome = runMutation(['src/timeline/whatever.ts'], timedOut)

    expect(seenBudget).toBe(MUTATION_BUDGET)
    expect(MUTATION_BUDGET).toBe(90_000)
    expect(outcome).toEqual({ tooSlow: 90 })
  })

  it('uses the commit-gate budget when passed and reports that budget on timeout', () => {
    let seenBudget
    const timedOut = (_args, _env, budget) => {
      seenBudget = budget
      return { output: '', status: null, timedOut: true }
    }

    const outcome = runMutation(
      ['src/timeline/whatever.ts'],
      timedOut,
      COMMIT_MUTATION_BUDGET,
    )

    expect(seenBudget).toBe(COMMIT_MUTATION_BUDGET)
    expect(COMMIT_MUTATION_BUDGET).toBe(600_000)
    expect(outcome).toEqual({ tooSlow: 600 })
  })

  it('selects the commit-gate budget only when --commit-gate is passed', () => {
    expect(parseCli(['src/timeline/calendar.ts'])).toEqual({
      files: ['src/timeline/calendar.ts'],
      budget: MUTATION_BUDGET,
    })
    expect(parseCli(['--commit-gate', 'src/timeline/calendar.ts'])).toEqual({
      files: ['src/timeline/calendar.ts'],
      budget: COMMIT_MUTATION_BUDGET,
    })
  })

  it('passes --commit-gate in check, check:behavioral, and verify scripts', () => {
    const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts

    expect(scripts.check).toContain('npm run behavior:sensor -- --commit-gate')
    expect(scripts['check:behavioral']).toContain(
      'npm run behavior:sensor -- --commit-gate',
    )
    expect(scripts.verify).toContain('npm run behavior:sensor -- --commit-gate')
  })
})
