import { spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { STOP_BUDGET, tooTightToReport } from './hook-budgets.mjs'
import { deadHooks, registeredHooks } from './registered-hooks.mjs'
import { lastSeen } from './sensor-liveness.mjs'

const projectRoot = path.resolve(import.meta.dirname, '..')

const runtimes = [
  {
    key: 'claude',
    name: 'Claude Code',
    manifest: '.claude/settings.json',
    adapters: ['.claude/hooks/post-edit-sensor.mjs', 'scripts/stop-sensor.mjs'],
  },
  {
    key: 'antigravity',
    name: 'Antigravity',
    manifest: '.agents/hooks.json',
    adapters: [
      '.agents/hooks/post-edit-sensor.mjs',
      '.agents/hooks/pre-invocation-sensor.mjs',
      '.agents/hooks/stop-sensor.mjs',
    ],
  },
]

function registeredSet(manifest, hooks) {
  return new Set(
    hooks.filter((hook) => hook.manifest === manifest).map((hook) => hook.script),
  )
}

function examine(runtime, hooks) {
  const wiredScripts = registeredSet(runtime.manifest, hooks)
  const adapters = runtime.adapters.map((adapter) => ({
    path: adapter,
    wired: wiredScripts.has(adapter),
    installed: existsSync(path.join(projectRoot, adapter)),
  }))

  return {
    ...runtime,
    wired: adapters.every((adapter) => adapter.wired),
    installed: adapters.every((adapter) => adapter.installed),
    adapters,
    firedAt: lastSeen(runtime.key),
  }
}

function when(at) {
  return at === null ? 'never' : new Date(at).toISOString().replace('T', ' ').slice(0, 16)
}

function mark(ok) {
  return ok ? 'ok' : 'MISSING'
}

function describe(state) {
  const adapterLines = state.adapters.map(
    (adapter) =>
      `    adapter     ${adapter.path}  ${mark(adapter.wired && adapter.installed)}`,
  )

  return [
    `  ${state.name}`,
    `    manifest    ${state.manifest}  ${mark(state.wired)}`,
    ...adapterLines,
    `    last fired  ${when(state.firedAt)}`,
  ].join('\n')
}

function stagedFiles() {
  const staged = spawnSync(
    'git',
    ['diff', '--cached', '--name-only', '--diff-filter=ACMR'],
    {
      cwd: projectRoot,
      encoding: 'utf8',
    },
  )

  return (staged.stdout ?? '').split('\n').filter(Boolean)
}

function newestStagedAt(files) {
  const times = files
    .map((file) => path.join(projectRoot, file))
    .filter((full) => existsSync(full))
    .map((full) => statSync(full).mtimeMs)

  return times.length === 0 ? null : Math.max(...times)
}

export function agentTierRan(states, files, now = Date.now()) {
  const newest = newestStagedAt(files)

  if (newest === null) return { ok: true, reason: 'nothing staged' }

  const latest = Math.max(...states.map((state) => state.firedAt ?? 0))

  if (latest === 0) {
    return { ok: false, reason: 'no runtime has ever fired the per-edit hook' }
  }
  if (latest < newest) {
    return {
      ok: false,
      reason: 'the newest staged file is newer than the last hook run',
    }
  }

  return { ok: true, reason: `last fired ${Math.round((now - latest) / 1000)}s ago` }
}

// SENSORS=git hands the sensors to a hook that may not be installed.
function commitGate(installed) {
  return `  Commit gate\n    .husky/pre-commit  ${mark(installed)}`
}

// A hook whose script is missing fails silently: no events, no ledger, no error.
function registrations(dead) {
  const lines = dead.map((hook) => `    ${hook.manifest} names ${hook.script}  MISSING`)

  return ['  Registered hooks', ...(lines.length ? lines : ['    all resolve  ok'])].join(
    '\n',
  )
}

// A Stop hook killed mid-run reports nothing, and nothing records that it was killed.
function patience(tight) {
  const lines = tight.map((t) => `    ${t.manifest} allows ${t.seconds}s  TOO TIGHT`)

  return [
    `  Stop tier (needs over ${STOP_BUDGET / 1000}s)`,
    ...(lines.length ? lines : ['    both runtimes outlast it  ok']),
    `    last completed  ${when(lastSeen('stop'))}`,
  ].join('\n')
}

function reportOn(states, dead) {
  const gateInstalled = existsSync(path.join(projectRoot, '.husky', 'pre-commit'))
  const tight = tooTightToReport()
  const broken = states.filter((state) => !state.wired || !state.installed)
  const body = [
    ...states.map(describe),
    commitGate(gateInstalled),
    registrations(dead),
    patience(tight),
  ].join('\n\n')

  process.stdout.write(`SENSORS DOCTOR\n\n${body}\n\n`)
  process.exitCode =
    broken.length + dead.length + tight.length + (gateInstalled ? 0 : 1) === 0 ? 0 : 1
}

const REFUSAL = [
  '',
  '  SENSORS=agent tells the commit gate that the cheap sensors already ran',
  '  inside the agent loop. There is no evidence they did.',
  '',
  '  Run `npm run sensors:doctor` to see which runtime is wired, or unset',
  '  SENSORS so the commit gate runs them itself.',
  '',
].join('\n')

function assertOn(states) {
  const verdict = agentTierRan(states, stagedFiles())

  if (verdict.ok) return

  process.stderr.write(`SENSORS DOCTOR: ${verdict.reason}.\n${REFUSAL}`)
  process.exitCode = 1
}

// Importing this module must not run it.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const hooks = registeredHooks()
  const states = runtimes.map((runtime) => examine(runtime, hooks))

  if (process.argv.includes('--assert')) assertOn(states)
  else reportOn(states, deadHooks(hooks))
}
