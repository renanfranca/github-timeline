import { expect, it } from 'vitest'
import { digest, SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  cpSync,
  symlinkSync,
  copyFileSync,
  existsSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { opening } from '../fixtures/activity'

it('publishes a coherent first snapshot without archive approval and validates the exact built data after removal', () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-release-'))
  try {
    const event = opening()
    const store = new SnapshotStore(join(root, 'timeline-data'))
    store.initialize()
    store.update({
      events: [event],
      coverage: [
        {
          source: 'rest-search',
          from: '2026-11-01',
          to: '2026-11-30',
          status: 'consulted',
          reasons: [],
        },
      ],
    })
    const source = process.cwd()
    for (const directory of ['scripts', 'src'])
      cpSync(join(source, directory), join(root, directory), { recursive: true })
    copyFileSync(join(source, 'package.json'), join(root, 'package.json'))
    symlinkSync(join(source, 'node_modules'), join(root, 'node_modules'))
    writeFileSync(
      join(root, '.gitignore'),
      'node_modules\nremote.git\ndocs/public/data\nartifact\noutput\nsummary\ntimeline-data/.lock\n',
    )
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim()
    git('init', '-b', 'main')
    git('config', 'user.name', 'Test')
    git('config', 'user.email', 'test@example.test')
    git('add', '.')
    git('commit', '-m', 'initial snapshot')
    git('init', '--bare', join(root, 'remote.git'))
    git('remote', 'add', 'origin', join(root, 'remote.git'))
    git('push', 'origin', 'main')
    const output = join(root, 'output')
    const summary = join(root, 'summary')
    const persist = () =>
      execFileSync('bash', [join(source, 'scripts/timeline/persist-snapshot.sh'), '2'], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary },
        stdio: ['ignore', 'pipe', 'pipe'],
      })

    persist()
    expect(existsSync(join(store.root, 'release-evidence.json'))).toBe(false)
    expect(readFileSync(output, 'utf8')).toContain('eligible=true')
    expect(readFileSync(output, 'utf8')).toContain('commit=' + git('rev-parse', 'HEAD'))
    const target = join(root, 'docs/public/data')
    store.prepare(target)
    const artifact = join(root, 'artifact/data')
    cpSync(target, artifact, { recursive: true })
    const manifestDigest = digest(readFileSync(join(artifact, 'manifest.json')))
    expect(store.validatePublic(artifact)).toBe(manifestDigest)
    writeFileSync(join(artifact, 'manifest.json'), '{}')
    expect(() => store.validatePublic(artifact)).toThrow()
    const cli = join(root, 'scripts/timeline/cli.ts')
    const tsx = join(source, 'node_modules/tsx/dist/cli.mjs')
    expect(() =>
      execFileSync(process.execPath, [tsx, cli, 'validate', '--release'], {
        cwd: root,
        stdio: 'pipe',
      }),
    ).toThrow(/release/)

    store.remove(event.id)
    writeFileSync(output, '')
    persist()
    expect(readFileSync(output, 'utf8')).toContain('eligible=true')
    expect(git('rev-parse', 'origin/main')).toBe(git('rev-parse', 'HEAD'))
    expect(store.validate().events).toEqual([])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}, 15000)
