import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// Not a dot-directory: TypeScript skips those, so a .ts fixture would go unparsed.
const scratchRoot = path.resolve('tests/scratch')

export function scratchSpace(prefix) {
  const root = mkdtempSync(path.join(tmpdir(), prefix))

  return {
    directory: (name) => mkdtempSync(path.join(root, name)),
    remove: () => rmSync(root, { recursive: true, force: true }),
  }
}

export function projectScratch(owner) {
  const root = path.join(scratchRoot, owner)

  return {
    file(name, contents) {
      mkdirSync(root, { recursive: true })
      const full = path.join(root, name)
      writeFileSync(full, contents)

      return path.relative(path.resolve(), full)
    },
    remove: () => rmSync(root, { recursive: true, force: true }),
  }
}

export function runSensor(script, target) {
  const result = spawnSync(process.execPath, [script, target], {
    cwd: path.resolve(),
    encoding: 'utf8',
  })

  return { output: result.stdout, status: result.status }
}

function finished(child) {
  return new Promise((resolve) => {
    let out = ''
    let err = ''

    child.stdout.on('data', (chunk) => {
      out += chunk
    })
    child.stderr.on('data', (chunk) => {
      err += chunk
    })
    child.on('close', (status) => resolve({ out, err, status }))
  })
}

export function fireHook(hook, payload, environment = {}, options = {}) {
  const cwd = options.cwd ?? process.cwd()
  const script = path.relative(cwd, path.resolve(hook))
  const child = spawn(process.execPath, [script], {
    cwd,
    env: { ...process.env, ...environment },
  })

  // A hook that stands down exits before it reads its input.
  child.stdin.on('error', () => {})
  child.stdin.end(JSON.stringify(payload))

  return finished(child)
}

export function runSensorsAtOnce(runs) {
  return Promise.all(
    runs.map(async ([script, target]) => {
      const child = spawn(process.execPath, [script, target], { cwd: path.resolve() })
      const { out, err, status } = await finished(child)

      return { output: `${out}${err}`, status }
    }),
  )
}

export function forgetSession(session) {
  rmSync(`reports/ledger/${session}.txt`, { force: true })
  rmSync(`reports/ledger/${session}.worktree.json`, { force: true })
  rmSync(`reports/ledger/${session}.pending-sensor.txt`, { force: true })
  rmSync(`reports/ledger/${session}.behavior.json`, { force: true })
  rmSync(`reports/ledger/${session}.design.json`, { force: true })
  rmSync(`reports/ledger/${session}.stop.log`, { force: true })
}
