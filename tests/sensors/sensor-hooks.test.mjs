import { afterAll, describe, expect, it } from 'vitest'

import { changedThisSession } from '../../scripts/session-ledger.mjs'

import { fireHook, forgetSession, projectScratch } from './sensor-harness.mjs'

const scratch = projectScratch('sensor-hooks')
const CLAUDE_HOOK = '.claude/hooks/post-edit-sensor.mjs'
const AGY_POST_HOOK = '.agents/hooks/post-edit-sensor.mjs'
const AGY_PRE_HOOK = '.agents/hooks/pre-invocation-sensor.mjs'
const TANGLED = 'export const tangled = (a, b, c, d, e) => (a && b && c && d ? a : e)\n'

afterAll(() => scratch.remove())

describe('the Claude Code adapter', () => {
  it('blocks the turn with coaching when a sensor fails', () => {
    const file = scratch.file('claude-bad.mjs', TANGLED)
    const { err, status } = fireHook(CLAUDE_HOOK, {
      session_id: 'claude-block',
      tool_input: { file_path: file },
    })

    expect(status).toBe(2)
    expect(err).toContain('SENSOR eslint: FAIL')
    expect(err).toContain('max-params')
  })

  it('says nothing when the edit is clean', () => {
    forgetSession('claude-quiet')
    const file = scratch.file('claude-good.mjs', "export const room = 'Vault'\n")
    const { out, err, status } = fireHook(CLAUDE_HOOK, {
      session_id: 'claude-quiet',
      tool_input: { file_path: file },
    })

    expect(status).toBe(0)
    expect(`${out}${err}`).toBe('')
  })

  it('records what it saw for later sensors to read', () => {
    forgetSession('claude-ledger')
    const file = scratch.file('claude-noted.mjs', "export const noted = 'yes'\n")

    fireHook(CLAUDE_HOOK, {
      session_id: 'claude-ledger',
      tool_input: { file_path: file },
    })

    expect(changedThisSession('claude-ledger')).toContain(file)
  })

  it('catches a file written by a shell command, which names no path', () => {
    forgetSession('claude-shell')
    fireHook(CLAUDE_HOOK, { session_id: 'claude-shell', tool_input: { command: 'ls' } })

    scratch.file('claude-shell-write.mjs', TANGLED)
    const { err, status } = fireHook(CLAUDE_HOOK, {
      session_id: 'claude-shell',
      tool_input: { command: 'python3 write_it.py' },
    })

    expect(status).toBe(2)
    expect(err).toContain('SENSOR eslint: FAIL')
  })

  it("leaves the suite's own fixtures alone when a live session is the one editing", () => {
    forgetSession('claude-live')
    const live = { VITEST: '' }
    fireHook(
      CLAUDE_HOOK,
      { session_id: 'claude-live', tool_input: { command: 'ls' } },
      live,
    )

    scratch.file('claude-live-fixture.mjs', TANGLED)
    const { err, status } = fireHook(
      CLAUDE_HOOK,
      { session_id: 'claude-live', tool_input: { command: 'python3 write_it.py' } },
      live,
    )

    expect(status).toBe(0)
    expect(err).toBe('')
  })

  it('stands down when the maintainer has chosen the git tier', () => {
    const file = scratch.file('claude-off.mjs', TANGLED)
    const { err, status } = fireHook(
      CLAUDE_HOOK,
      { session_id: 'claude-off', tool_input: { file_path: file } },
      { SENSORS: 'git' },
    )

    expect(status).toBe(0)
    expect(err).toBe('')
  })
})

describe('the Antigravity adapters', () => {
  it('returns overwriteResult with coaching on a failing edit tool call', () => {
    const file = scratch.file('agy-bad.mjs', TANGLED)
    const { out, status } = fireHook(AGY_POST_HOOK, {
      conversationId: 'agy-block',
      toolCall: { name: 'edit_file', args: { Path: file } },
    })
    const parsed = JSON.parse(out)

    expect(status).toBe(0)
    expect(parsed.overwriteResult).toContain('SENSOR eslint: FAIL')
    expect(parsed.overwriteResult).toContain('max-params')
  })

  it('returns an empty object when the edit is clean', () => {
    forgetSession('agy-quiet')
    const file = scratch.file('agy-good.mjs', "export const room = 'Vault'\n")
    const { out, status } = fireHook(AGY_POST_HOOK, {
      conversationId: 'agy-quiet',
      toolCall: { name: 'write_file', args: { Path: file } },
    })

    expect(status).toBe(0)
    expect(JSON.parse(out)).toEqual({})
  })

  it('records edited files in the ledger using conversationId', () => {
    forgetSession('agy-ledger')
    const file = scratch.file('agy-noted.mjs', "export const noted = 'yes'\n")

    fireHook(AGY_POST_HOOK, {
      conversationId: 'agy-ledger',
      toolCall: { name: 'edit_file', args: { Path: file } },
    })

    expect(changedThisSession('agy-ledger')).toContain(file)
  })

  it('defers run_command findings and delivers them once on PreInvocation', () => {
    forgetSession('agy-shell')
    fireHook(AGY_POST_HOOK, {
      conversationId: 'agy-shell',
      toolCall: { name: 'run_command', args: { CommandLine: 'ls' } },
    })

    scratch.file('agy-shell-write.mjs', TANGLED)
    const post = fireHook(AGY_POST_HOOK, {
      conversationId: 'agy-shell',
      toolCall: { name: 'run_command', args: { CommandLine: 'python3 write_it.py' } },
    })

    expect(JSON.parse(post.out)).toEqual({})

    const firstPre = fireHook(AGY_PRE_HOOK, { conversationId: 'agy-shell' })
    const message = JSON.parse(firstPre.out).injectSteps[0].systemMessage.systemMessage

    expect(message).toContain('SENSOR eslint: FAIL')

    const secondPre = fireHook(AGY_PRE_HOOK, { conversationId: 'agy-shell' })

    expect(JSON.parse(secondPre.out)).toEqual({})
  })

  it('stands down when the maintainer has chosen the git tier', () => {
    const file = scratch.file('agy-off.mjs', TANGLED)
    const { out, status } = fireHook(
      AGY_POST_HOOK,
      {
        conversationId: 'agy-off',
        toolCall: { name: 'edit_file', args: { Path: file } },
      },
      { SENSORS: 'git' },
    )

    expect(status).toBe(0)
    expect(JSON.parse(out)).toEqual({})
  })
})
