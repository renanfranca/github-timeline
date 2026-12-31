import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

const projectRoot = path.resolve(import.meta.dirname, '..')
const HUSKY_HOOKS_PATH = '.husky/_'

export function commitGateInstalled(root = projectRoot) {
  const hooksPath = spawnSync('git', ['config', '--get', 'core.hooksPath'], {
    cwd: root,
    encoding: 'utf8',
  }).stdout?.trim()

  return (
    hooksPath === HUSKY_HOOKS_PATH &&
    existsSync(path.join(root, '.husky', '_', 'pre-commit')) &&
    existsSync(path.join(root, '.husky', 'pre-commit'))
  )
}
