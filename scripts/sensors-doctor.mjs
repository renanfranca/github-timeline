import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { commitGateInstalled } from './commit-gate.mjs'
import { STOP_BUDGET, tooTightToReport } from './hook-budgets.mjs'
import { deadHooks, registeredHooks } from './registered-hooks.mjs'
import { lastSeen } from './sensor-liveness.mjs'
import { agentTierRan, stagedFiles } from './staged-evidence.mjs'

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
  const gateInstalled = commitGateInstalled(projectRoot)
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
