import { readFileSync, rmSync } from 'node:fs'
import path from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { lastSeen, stamp } from '../../scripts/sensor-liveness.mjs'
import { changedThisSession, record } from '../../scripts/session-ledger.mjs'
import { stopLogPath } from '../../scripts/stop-log.mjs'
import { fireHook, forgetSession, projectScratch } from './sensor-harness.mjs'

const scratch = projectScratch('antigravity-hooks')
const AGY_CWD = { cwd: path.resolve('.agents') }
const BASELINE = 'scripts/worktree-baseline.mjs'
const AGY_POST = '.agents/hooks/post-edit-sensor.mjs'
const AGY_PRE = '.agents/hooks/pre-invocation-sensor.mjs'
const AGY_STOP = '.agents/hooks/stop-sensor.mjs'
const CLAUDE_STOP = 'scripts/stop-sensor.mjs'
const TANGLED = 'export const tangled = (a, b, c, d, e) => (a && b && c && d ? a : e)\n'
const SESSIONS = [
  'agy-baseline',
  'agy-failed-edit',
  'agy-failed-cmd',
  'agy-multi-cmd',
  'agy-not-idle',
  'agy-stop-log',
  'claude-stop-log',
]

afterAll(() => {
  scratch.remove()
  SESSIONS.forEach(forgetSession)
})

function runShell(id, command, extra = {}) {
  return fireHook(
    AGY_POST,
    {
      conversationId: id,
      ...extra,
      toolCall: { name: 'run_command', args: { CommandLine: command } },
    },
    {},
    AGY_CWD,
  )
}

function shellWrites(id, file, command, extra = {}) {
  scratch.file(file, TANGLED)

  return runShell(id, command, extra)
}

function preInvoke(id) {
  return fireHook(AGY_PRE, { conversationId: id }, {}, AGY_CWD)
}

function systemText(result) {
  return JSON.parse(result.out).injectSteps[0].systemMessage.systemMessage
}

function givenCleanSession(id, file) {
  forgetSession(id)
  record(id, [file])
}

describe('Antigravity hooks run from .agents/', () => {
  it('writes the SessionStart baseline once and keeps it on resume', async () => {
    const id = 'agy-baseline'
    forgetSession(id)
    const first = await fireHook(BASELINE, { conversationId: id }, {}, AGY_CWD)
    const baselinePath = `reports/ledger/${id}.worktree.json`
    const saved = readFileSync(baselinePath, 'utf8')

    scratch.file('after-start.mjs', "export const added = 'later'\n")
    const resumed = await fireHook(BASELINE, { conversationId: id }, {}, AGY_CWD)

    expect(first.status).toBe(0)
    expect(JSON.parse(first.out)).toEqual({})
    expect(resumed.status).toBe(0)
    expect(JSON.parse(resumed.out)).toEqual({})
    expect(readFileSync(baselinePath, 'utf8')).toBe(saved)
  })

  it('ignores failed edit_file calls without touching ledger or liveness', async () => {
    const id = 'agy-failed-edit'
    forgetSession(id)
    const file = scratch.file('agy-untouched.mjs', TANGLED)
    stamp('antigravity', 1000)

    const result = await fireHook(
      AGY_POST,
      {
        conversationId: id,
        error: 'target not found',
        toolCall: { name: 'edit_file', args: { Path: file } },
      },
      {},
      AGY_CWD,
    )

    expect(result.status).toBe(0)
    expect(JSON.parse(result.out)).toEqual({})
    expect(changedThisSession(id)).toEqual([])
    expect(lastSeen('antigravity')).toBe(1000)
  })

  it('still inspects files written by a failing run_command', async () => {
    const id = 'agy-failed-cmd'
    forgetSession(id)
    await runShell(id, 'ls')

    scratch.file('agy-failed-cmd.mjs', TANGLED)
    const post = await runShell(id, 'node write.mjs', { error: 'exit status 1' })
    const pre = await preInvoke(id)

    expect(JSON.parse(post.out)).toEqual({})
    expect(systemText(pre)).toContain('agy-failed-cmd.mjs')
  })

  it('accumulates findings from multiple run_command calls before PreInvocation', async () => {
    const id = 'agy-multi-cmd'
    forgetSession(id)
    await runShell(id, 'ls')
    await shellWrites(id, 'agy-multi-first.mjs', 'node first.mjs')
    await shellWrites(id, 'agy-multi-second.mjs', 'node second.mjs')

    const firstPre = await preInvoke(id)
    const secondPre = await preInvoke(id)

    expect(systemText(firstPre)).toContain('agy-multi-first.mjs')
    expect(systemText(firstPre)).toContain('agy-multi-second.mjs')
    expect(JSON.parse(secondPre.out)).toEqual({})
  })

  it('skips the Stop hook immediately when fullyIdle is false', async () => {
    const id = 'agy-not-idle'
    forgetSession(id)
    rmSync('reports/ledger/.last-stop', { force: true })

    const result = await fireHook(
      AGY_STOP,
      { conversationId: id, terminationReason: 'NO_TOOL_CALL', fullyIdle: false },
      {},
      AGY_CWD,
    )

    expect(result.status).toBe(0)
    expect(JSON.parse(result.out)).toEqual({ decision: 'allow' })
    expect(lastSeen('stop')).toBe(null)
  })

  it('records stop log entries for both Antigravity and Claude Code', async () => {
    const clean = scratch.file('agy-stop-clean.mjs', 'export const ok = 1\n')
    givenCleanSession('agy-stop-log', clean)
    givenCleanSession('claude-stop-log', clean)
    const agyPayload = {
      conversationId: 'agy-stop-log',
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
    }
    await fireHook(AGY_STOP, agyPayload, {}, AGY_CWD)
    await fireHook(CLAUDE_STOP, {
      session_id: 'claude-stop-log',
      stop_hook_active: false,
    })

    expect(readFileSync(stopLogPath('agy-stop-log'), 'utf8')).toMatch(
      /runtime=antigravity.*answer=allow.*took=\d+\.\ds/,
    )
    expect(readFileSync(stopLogPath('claude-stop-log'), 'utf8')).toMatch(
      /runtime=claude.*answer=allow.*took=\d+\.\ds/,
    )
  })
})
