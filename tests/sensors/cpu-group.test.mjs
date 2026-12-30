import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { afterAll, afterEach, describe, expect, it } from 'vitest'

import { fireHook, scratchSpace } from './sensor-harness.mjs'
import { turnProbe } from './turn-fixture.mjs'

const session = 'cpu-group-probe'
const source = 'src/timeline/cpu-group-probe.ts'
const spec = 'tests/behavior/cpu-group-probe.test.ts'

const UNUSED = 'const unused = 1\n'

// Records what it was asked for, then runs the command as the real one does.
const FAKE_SYSTEMD_RUN = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$CPU_GROUP_LOG"
while [[ "$1" == -* ]]; do
  case "$1" in
    --) shift; break ;;
    -p) shift 2 ;;
    *) shift ;;
  esac
done
exec "$@"
`

const space = scratchSpace('cpu-group-')
const bin = space.directory('bin-')
const log = path.join(bin, 'asked.log')
const fake = path.join(bin, 'systemd-run')

writeFileSync(fake, FAKE_SYSTEMD_RUN)
chmodSync(fake, 0o755)

const outsideAnyGroup = {
  PATH: `${bin}${path.delimiter}${process.env.PATH}`,
  CPU_GROUP_LOG: log,
  CPU_SHARE_GROUP: undefined,
}

const probe = turnProbe({ session, source, spec })

function groupsStarted() {
  if (!existsSync(log)) return []

  return readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line.includes(' -- '))
}

afterEach(() => {
  probe.uproot()
  rmSync(log, { force: true })
  rmSync(path.resolve('reports/ledger', `${session}.behavior.json`), { force: true })
})

afterAll(() => space.remove())

const STOP_HOOKS = [
  {
    hook: 'scripts/stop-sensor.mjs',
    payload: { session_id: session, stop_hook_active: false },
    decision: 'block',
  },
  {
    hook: '.agents/hooks/stop-sensor.mjs',
    payload: { conversationId: session, terminationReason: 'NO_TOOL_CALL' },
    decision: 'continue',
  },
]

describe.each(STOP_HOOKS)('the CPU group of $hook', ({ hook, payload, decision }) => {
  it('starts once, and the hook still answers for the turn on its input', async () => {
    probe.plant(UNUSED, UNUSED)

    const { out, status } = await fireHook(hook, payload, outsideAnyGroup)

    expect(groupsStarted()).toEqual([expect.stringContaining(hook)])
    expect(JSON.parse(out)).toMatchObject({
      decision,
      reason: expect.stringContaining(source),
    })
    expect(status).toBe(0)
  }, 120_000)

  it('keeps the exit code of a hook that fails', async () => {
    const { status } = await fireHook(hook, null, outsideAnyGroup)

    expect(groupsStarted()).toEqual([expect.stringContaining(hook)])
    expect(status).toBe(1)
  }, 120_000)
})

describe('the CPU group of the behavior sensor run by hand', () => {
  const sensor = 'scripts/behavior-sensor.mjs'

  function runByHand(file) {
    return spawnSync(process.execPath, [sensor, '--commit-gate', file], {
      encoding: 'utf8',
      env: { ...process.env, ...outsideAnyGroup },
    })
  }

  it('starts once and keeps the files it was given', () => {
    const { stdout, status } = runByHand('src/timeline/never-written.ts')

    expect(groupsStarted()).toEqual([
      expect.stringContaining(`${sensor} --commit-gate src/timeline/never-written.ts`),
    ])
    expect(stdout).toContain('src/timeline/never-written.ts')
    expect(status).toBe(0)
  })

  it('keeps the exit code of a failing run', () => {
    const { stdout, status } = runByHand('src/timeline/calendar.ts:1:1-1:2')

    expect(groupsStarted()).toHaveLength(1)
    expect(stdout).toContain('SENSOR behavior: FAIL')
    expect(status).toBe(1)
  })
})
