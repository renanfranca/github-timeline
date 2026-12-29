import { spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'

const projectRoot = path.resolve(import.meta.dirname, '..')

export function stagedFiles() {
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
