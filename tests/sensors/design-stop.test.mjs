import { afterEach, describe, expect, it } from 'vitest'

import { recordReview } from '../../scripts/design-ledger.mjs'
import { antigravityStopAnswer, stopAnswer } from '../../scripts/stop-answer.mjs'
import { behaviorPassed, changed, endOfTurn, forget, session } from './end-of-turn.mjs'

const behaviorFailed = {
  passed: false,
  outcome: 'fail',
  findings: [{ rule: 'mutant-survived', where: 'src/timeline/a.ts:2' }],
  report: 'SENSOR behavior: FAIL (1 finding)\n',
}

describe('the design gate at the end of a turn', () => {
  afterEach(forget)

  it('blocks once the cheap and behavioral tiers are green and no review is on file', () => {
    const answer = endOfTurn()

    expect(answer.decision).toBe('block')
    expect(answer.reason).toContain('SENSOR design: DUE')
    expect(answer.reason).toContain('scripts/design-gate.mjs')
  })

  it('carries the behavioral accounting into the block, so nothing is lost', () => {
    expect(endOfTurn().reason).toContain('4 mutants · 4 killed')
  })

  it('says nothing when Claude Code is answering its own block', () => {
    expect(endOfTurn({ stop_hook_active: true })).toMatchObject({ continue: true })
  })

  it('says nothing when Antigravity is answering its own block', () => {
    const answer = antigravityStopAnswer(
      { conversationId: session, continuationActive: true },
      changed,
      behaviorPassed,
    )

    expect(answer).toEqual({ decision: 'allow' })
  })

  it('maps a due review to strict Antigravity protojson keys', () => {
    const answer = antigravityStopAnswer(
      { conversationId: session, continuationActive: false },
      changed,
      behaviorPassed,
    )

    expect(Object.keys(answer).sort()).toEqual(['decision', 'reason'])
    expect(answer.decision).toBe('continue')
    expect(answer.reason).toContain('SENSOR design: DUE')
  })

  it('lets the turn end once a review is recorded, and says what it found', () => {
    recordReview(session, { at: '2026-08-22T09:00:00.000Z', findings: 2 })
    const answer = endOfTurn()

    expect(answer.decision).toBeUndefined()
    expect(answer.systemMessage).toContain('2 findings')
  })

  it('stops asking after the second time it is ignored', () => {
    endOfTurn()
    endOfTurn()
    const third = endOfTurn()

    expect(third.decision).toBeUndefined()
    expect(third.systemMessage).toContain('never recorded')
  })

  it('holds back while the behavioral sensor still has findings', () => {
    const answer = stopAnswer({ session_id: session }, changed, behaviorFailed)

    expect(answer.reason).not.toContain('SENSOR design: DUE')
  })
})
