import { expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { synchronize } from '../../scripts/timeline/synchronize'

it('persists an actual partially acquired snapshot and permits publication without archive evidence, with no redundant commit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-workflow-'))
  try {
    const repository = join(root, 'checkout')
    mkdirSync(repository)
    const source = process.cwd()
    for (const directory of ['scripts', 'src']) cpSync(join(source, directory), join(repository, directory), { recursive: true })
    copyFileSync(join(source, 'package.json'), join(repository, 'package.json'))
    symlinkSync(join(source, 'node_modules'), join(repository, 'node_modules'))
    writeFileSync(join(repository, '.gitignore'), 'node_modules\n.timeline-state\ntimeline-data/.lock\n')
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
    git('init', '-b', 'main')
    git('config', 'user.name', 'Test')
    git('config', 'user.email', 'test@example.test')
    const store = new SnapshotStore(join(repository, 'timeline-data'))
    store.initialize()
    git('add', '.')
    git('commit', '-m', 'initial')
    git('init', '--bare', join(root, 'remote.git'))
    git('remote', 'add', 'origin', join(root, 'remote.git'))
    git('push', 'origin', 'main')
    const original = git('rev-parse', 'HEAD')
    const actor = { id: 6011616, login: 'renanfranca' }
    const json = (data: unknown) => new Response(JSON.stringify(data))
    let failSearch = true
    const client = () => new GitHubRest({ sleep: async () => {}, transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return json({ ...actor, created_at: '2013-11-22T16:03:44Z' })
      if (path.endsWith('/events/public')) return json([{ id: '900', type: 'WatchEvent', actor, repo: { id: 42, name: 'example/project' }, created_at: '2026-12-19T11:00:00Z', payload: { action: 'started' } }])
      if (path === '/repos/example/project') return json({ id: 42, full_name: 'example/project', private: false, html_url: 'https://github.com/example/project' })
      if (!failSearch && path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      return new Response(null, { status: 503 })
    } })
    const acquisition = await synchronize(store, client(), 'recent', { now: Date.parse('2026-12-20T12:00:00Z') })
    expect(acquisition.failed).toBe(true)
    expect(acquisition.snapshot.events).toHaveLength(1)
    const output = join(root, 'output')
    const summary = join(root, 'summary')
    const persist = (status: number) => execFileSync('bash', [join(source, 'scripts/timeline/persist-snapshot.sh'), String(status)], {
      cwd: repository, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary }, stdio: ['ignore', 'pipe', 'pipe'],
    })

    persist(acquisition.failed ? 2 : 0)
    const committed = git('rev-parse', 'HEAD')
    expect(committed).not.toBe(original)
    expect(git('rev-parse', 'origin/main')).toBe(committed)
    const raw = acquisition.snapshot.sources[0]
    const rawPath = 'timeline-data/source-objects/' + raw.digest + '.json'
    const rawBytes = git('show', 'HEAD:' + rawPath)
    expect(JSON.parse(rawBytes)).toEqual(raw.record)
    expect(git('ls-tree', '-r', '--name-only', 'HEAD')).toContain('timeline-data/source-indexes/')
    writeFileSync(join(repository, rawPath), '{}')
    expect(() => persist(2)).toThrow()
    expect(git('rev-parse', 'origin/main')).toBe(committed)
    git('restore', rawPath)
    const unexpected = join(store.root, 'source-objects', 'unknown.json')
    writeFileSync(unexpected, '{}')
    expect(() => persist(2)).toThrow()
    rmSync(unexpected)
    expect(JSON.parse(git('show', 'HEAD:timeline-data/manifest.json')).collector.settled['rest-events']).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
    expect(readFileSync(output, 'utf8')).toContain('eligible=true')
    expect(readFileSync(output, 'utf8')).toContain('acquisition=2')
    expect(readFileSync(summary, 'utf8')).toContain('Acquisition incomplete')
    failSearch = false
    const recovered = await synchronize(new SnapshotStore(store.root), client(), 'recent', { now: Date.parse('2026-12-20T18:00:00Z') })
    expect(recovered.failed).toBe(false)
    expect(recovered.snapshot.events).toHaveLength(1)
    expect(recovered.snapshot.manifest.collector.settled['rest-search']).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
    persist(0)
    const recoveredCommit = git('rev-parse', 'HEAD')
    expect(recoveredCommit).not.toBe(committed)
    persist(0)
    expect(git('rev-parse', 'HEAD')).toBe(recoveredCommit)
    expect(readFileSync(summary, 'utf8')).toContain('no material snapshot change')
    store.remove(acquisition.snapshot.events[0].id)
    persist(2)
    expect(git('show', 'HEAD:' + rawPath)).toBe(rawBytes)
    expect(store.validate().events).toEqual([])

    store.update({ settled: { 'rest-search': [{ from: '2026-12-20', to: '2026-12-20' }] } })
    writeFileSync(output, '')
    persist(3)
    expect(readFileSync(output, 'utf8')).toContain('eligible=false')
    expect(readFileSync(output, 'utf8')).toContain('acquisition=3')
    const invalidConfigCommit = git('rev-parse', 'HEAD')
    expect(invalidConfigCommit).not.toBe(recoveredCommit)
    expect(git('rev-parse', 'origin/main')).toBe(invalidConfigCommit)

    writeFileSync(join(store.root, 'manifest.json'), '{}')
    expect(() => persist(2)).toThrow()
    expect(git('rev-parse', 'origin/main')).toBe(invalidConfigCommit)
    git('restore', 'timeline-data/manifest.json')
    store.update({ settled: { 'rest-search': [{ from: '2026-12-21', to: '2026-12-21' }] } })
    const hook = join(root, 'remote.git/hooks/pre-receive')
    writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    writeFileSync(output, '')
    expect(() => persist(2)).toThrow()
    expect(readFileSync(output, 'utf8')).not.toContain('eligible=')
    expect(git('rev-parse', 'origin/main')).toBe(invalidConfigCommit)
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 20000)
