import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'

const source = process.cwd()

// What the timeline commands need to run from another directory.
export function copySources(repository: string): void {
  for (const directory of ['scripts', 'src'])
    cpSync(join(source, directory), join(repository, directory), { recursive: true })
  copyFileSync(join(source, 'package.json'), join(repository, 'package.json'))
  symlinkSync(join(source, 'node_modules'), join(repository, 'node_modules'))
}

function copyProject(repository: string): void {
  mkdirSync(repository)
  copySources(repository)
  writeFileSync(
    join(repository, '.gitignore'),
    'node_modules\n.timeline-state\ntimeline-data/.lock\n',
  )
}

// A real Git checkout with its own remote, where the publication script of the workflow can run.
export function publicationCheckout(root: string) {
  const repository = join(root, 'checkout')
  const remote = join(root, 'remote.git')
  const [output, summary] = [join(root, 'output'), join(root, 'summary')]
  copyProject(repository)
  const run = (program: string, args: string[], env: Record<string, string> = {}) =>
    execFileSync(program, args, {
      cwd: repository,
      encoding: 'utf8',
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  const git = (...args: string[]) => run('git', args)
  git('init', '-b', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.test')
  const store = new SnapshotStore(join(repository, 'timeline-data'))
  store.initialize()
  git('add', '.')
  git('commit', '-m', 'initial')
  git('init', '--bare', remote)
  git('remote', 'add', 'origin', remote)
  git('push', 'origin', 'main')
  return {
    repository,
    remote,
    store,
    git,
    head: () => git('rev-parse', 'HEAD'),
    published: () => git('rev-parse', 'origin/main'),
    output: () => readFileSync(output, 'utf8'),
    summary: () => readFileSync(summary, 'utf8'),
    // Publishes the store after an acquisition that ended with the given status.
    persist: (status: number) => {
      writeFileSync(output, '')
      const script = join(source, 'scripts/timeline/persist-snapshot.sh')
      return run('bash', [script, String(status)], {
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: summary,
      })
    },
  }
}
