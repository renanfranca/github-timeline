import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { readJsonOr } from './json-file.mjs'
import { node } from './node-runner.mjs'

const projectRoot = path.resolve(import.meta.dirname, '..')
const strykerBin = path.join(
  projectRoot,
  'node_modules',
  '@stryker-mutator',
  'core',
  'bin',
  'stryker.js',
)

const mutationRoot = path.join(projectRoot, 'reports', 'mutation')
const strykerRoot = path.join(projectRoot, '.stryker-tmp')

export const MUTATION_BUDGET = 90_000
export const COMMIT_MUTATION_BUDGET = 600_000
const MUTANT_ALLOWANCE = 5_000
// A timeout counts as a kill, so slowness on a busy machine must not reach it.
const COMMIT_MUTANT_ALLOWANCE = 40_000
const runRoot = path.join(mutationRoot, String(process.pid))

export const viewablePath = path.join(mutationRoot, 'mutation.html')
export const readablePath = path.join(mutationRoot, 'mutation.json')
const stampPath = path.join(mutationRoot, 'mutation.stamp.json')

// A fixed report path is how two concurrent runs read each other's answer.
function runConfig(files, budget) {
  const overrides = {
    mutate: files,
    timeoutMS:
      budget === COMMIT_MUTATION_BUDGET ? COMMIT_MUTANT_ALLOWANCE : MUTANT_ALLOWANCE,
    tempDirName: path.join('.stryker-tmp', String(process.pid)),
    jsonReporter: { fileName: `reports/mutation/${process.pid}/mutation.json` },
    htmlReporter: { fileName: `reports/mutation/${process.pid}/mutation.html` },
  }

  return `import base from '../../../stryker.config.mjs'\n\nexport default { ...base, ...${JSON.stringify(overrides)} }\n`
}

function writeRunConfig(files, budget) {
  const file = path.join(runRoot, 'stryker.run.mjs')

  mkdirSync(runRoot, { recursive: true })
  writeFileSync(file, runConfig(files, budget))

  return file
}

function alive(pid) {
  try {
    process.kill(pid, 0)

    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

function reapDeadPids(root) {
  if (!existsSync(root)) return

  readdirSync(root)
    .filter((entry) => /^\d+$/.test(entry) && !alive(Number(entry)))
    .forEach((entry) => rmSync(path.join(root, entry), { recursive: true, force: true }))
}

// A killed run leaves both its directories behind; nothing else would remove them.
function sweepStaleRuns() {
  reapDeadPids(mutationRoot)
  reapDeadPids(strykerRoot)
}

// Written beside, then renamed: a reader never sees half a stamp.
function writeStamp(stamp) {
  const beside = `${stampPath}.${process.pid}`

  try {
    writeFileSync(beside, JSON.stringify(stamp))
    renameSync(beside, stampPath)
  } catch {
    rmSync(beside, { force: true })
  }
}

// The html is for a person, the json for whatever reads the findings back.
function promote(name, destination) {
  const produced = path.join(runRoot, name)

  if (existsSync(produced)) renameSync(produced, destination)
}

function publishReport(files, at) {
  promote('mutation.html', viewablePath)
  promote('mutation.json', readablePath)
  writeStamp({ at, files, run: process.pid, current: true })
  rmSync(runRoot, { recursive: true, force: true })
}

export function reportStamp() {
  return readJsonOr(stampPath)
}

// Only its own report: a slow run must not mark a newer one stale.
export function markReportStale(startedAt) {
  const stamp = reportStamp()

  if (!stamp || stamp.current === false) return
  if (startedAt && stamp.at > startedAt) return

  writeStamp({ ...stamp, current: false })
}

function abandonRun(outcome) {
  rmSync(runRoot, { recursive: true, force: true })

  return outcome
}

function crashOf(produced, output) {
  return existsSync(produced)
    ? `${output}\n\nThe mutation report was unreadable.`
    : output
}

export function runMutation(files, run = node, budget = MUTATION_BUDGET) {
  sweepStaleRuns()
  const config = writeRunConfig(files, budget)
  const { output, timedOut } = run([strykerBin, 'run', config], {}, budget)
  const produced = path.join(runRoot, 'mutation.json')

  if (timedOut) return abandonRun({ tooSlow: budget / 1000 })

  const report = readJsonOr(produced)

  if (report === null) return abandonRun({ crashed: crashOf(produced, output) })

  publishReport(files, new Date().toISOString())

  return { report }
}
