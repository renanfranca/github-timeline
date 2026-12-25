import { expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { digest, SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { opening } from '../fixtures/activity'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-test-')

it('removes exactly one logical event through the CLI, preserves coverage and prevents replay after an interrupted concurrent update', async () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(join(root, 'timeline-data'))
  store.initialize()
  const selected = opening({ sourceRefs: [{ source: 'rest-events', id: '900' }, { source: 'rest-search', id: 'pr_opened:7' }] })
  const merge = opening({ type: 'pr_merged', id: 'repo:42:pr_merged:7' })
  const other = opening({ id: 'repo:43:pr_opened:7', repository: { id: 43, name: 'example/other' }, url: 'https://github.com/example/other/pull/7', sourceRefs: [{ source: 'rest-search', id: 'pr_opened:7' }] })
  const coverage = { source: 'rest-search' as const, from: '2026-11-01', to: '2026-11-30', status: 'consulted' as const, reasons: [] }
  const before = store.update({ events: [selected, merge, other], coverage: [coverage] })
  const manifestPath = join(store.root, 'manifest.json')
  const original = readFileSync(manifestPath, 'utf8')
  const cli = join(process.cwd(), 'scripts/timeline/cli.ts')
  const tsx = join(process.cwd(), 'node_modules/tsx/dist/cli.mjs')
  const run = (id: string) => promisify(execFile)(process.execPath, [tsx, cli, 'remove', '--id', id], { cwd: root })

  await run(selected.id)
  const removed = readFileSync(manifestPath, 'utf8')
  const snapshot = store.validate()
  expect(snapshot.events.map(event => event.id).sort()).toEqual([merge.id, other.id].sort())
  expect(snapshot.manifest.months[0]).toMatchObject({ count: 2, coverage: [coverage] })
  expect(snapshot.manifest.months[0].digest).not.toBe(before.manifest.months[0].digest)
  expect(removed).not.toBe(original)
  expect(removed).not.toContain(selected.id)
  await run(selected.id)
  await expect(run('unknown')).rejects.toThrow(/unknown/i)
  expect(readFileSync(manifestPath, 'utf8')).toBe(removed)
  const replay = new SnapshotStore(store.root).update({ events: [selected, other] })
  expect(replay.events.map(event => event.id).sort()).toEqual([merge.id, other.id].sort())
  expect(readFileSync(manifestPath, 'utf8')).toBe(removed)
  const target = join(root, 'public')
  store.prepare(target)
  expect(readFileSync(join(target, 'manifest.json'), 'utf8')).not.toContain('exclusions')
  expect(readFileSync(join(target, '2026/2026-11.json'), 'utf8')).not.toContain(selected.id)
})

it('keeps exclusion and event removal atomic across interruption and suppresses a previously verified candidate at insertion', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root)
  store.initialize()
  const event = opening()
  store.update({ events: [event] })
  expect(() => store.remove(event.id, phase => {
    if (phase === 'staged') throw new Error('interrupted')
  })).toThrow('interrupted')
  const old = store.recover()
  expect(old.events).toEqual([event])
  expect(old.manifest.collector.exclusions).toEqual([])
  expect(() => store.remove(event.id, phase => {
    if (phase === 'committed') throw new Error('interrupted')
  })).toThrow('interrupted')
  const committed = store.recover()
  expect(committed.events).toEqual([])
  expect(committed.manifest.collector.exclusions.length).toBeGreaterThan(0)
  expect(store.update({ events: [event] }).events).toEqual([])
})

it('keeps commit exclusions repository-scoped and push exclusions occurrence-scoped', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root)
  store.initialize()
  const sha = 'a'.repeat(40)
  const commit = opening({
    id: 'repo:42:commit:' + sha, type: 'commit', resource: { sha },
    url: 'https://github.com/example/project/commit/' + sha,
    sourceRefs: [{ source: 'rest-search', id: 'commit:' + sha }],
  })
  const otherCommit = opening({
    ...commit, id: 'repo:43:commit:' + sha, repository: { id: 43, name: 'example/other' },
    url: 'https://github.com/example/other/commit/' + sha,
  })
  const push = opening({ id: 'event:900', type: 'push', resource: { ref: 'refs/heads/main', head: sha }, sourceRefs: [{ source: 'rest-events', id: '900' }] })
  const otherPush = opening({ ...push, id: 'event:901', sourceRefs: [{ source: 'rest-events', id: '901' }] })
  store.update({ events: [commit, otherCommit, push, otherPush] })

  store.remove(commit.id)
  store.remove(push.id)
  const result = new SnapshotStore(root).update({ events: [
    { ...commit, sourceRefs: [{ source: 'gharchive', id: 'commit:' + sha }] },
    { ...push, sourceRefs: [{ source: 'gharchive', id: '900' }] },
    otherCommit, otherPush,
  ] })
  expect(result.events.map(event => event.id).sort()).toEqual([otherCommit.id, otherPush.id].sort())
})

it('preserves an existing version 4 name-only exclusion and bridges replay using retained original associations', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root)
  store.initialize()
  const provisional = opening({ id: 'repo:example/project:pr_opened:7', repository: { name: 'example/project' } })
  const capture = { source: 'rest-search' as const, kind: 'original' as const, identity: 'pr:7', day: '2026-11-30',
    capturedAt: '2026-12-20T12:00:00Z', record: { number: 7, body: 'Original body' }, events: [provisional] }
  const acquired = store.update({ events: [provisional], captures: [capture] })
  const removed = store.remove(provisional.id)
  // Recreate the original v4 exact hashes, which predate corroborated bridges.
  const oldExclusions = [digest('logical:' + provisional.id), digest(JSON.stringify(['example/project', 'pr_opened', 'rest-search', 'pr:7:opened']))].sort()
  const manifest = { ...removed.manifest, collector: { ...removed.manifest.collector, exclusions: oldExclusions } }
  const manifestPath = join(root, 'manifest.json')
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  store.migrate()
  const migrated = readFileSync(manifestPath, 'utf8')
  store.migrate()
  expect(readFileSync(manifestPath, 'utf8')).toBe(migrated)
  expect(store.validate().manifest.collector.exclusions).toEqual(oldExclusions)

  const numeric = opening({ sourceRefs: [{ source: 'gharchive', id: '777' }] })
  const replay = new SnapshotStore(root).update({ events: [numeric], captures: [
    { ...capture, source: 'gharchive', identity: '777', record: { id: '777', body: 'New original' }, events: [numeric] },
  ] })
  expect(replay.events).toEqual([])
  expect(replay.manifest.collector.exclusions).toEqual(expect.arrayContaining(oldExclusions))
  expect(replay.sources.map(source => source.digest)).toContain(acquired.sources[0].digest)
  expect(replay.sources).toHaveLength(2)
  expect(store.rebuild().events).toEqual([])
  expect(store.export({ from: '2026-11-30', to: '2026-11-30' }).records).toEqual([])
})

it('omits related name-only raw evidence after numeric removal while keeping a separate normalized action', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root)
  store.initialize()
  const first = opening()
  const merge = opening({ id: 'repo:example/project:pr_merged:7', type: 'pr_merged',
    repository: { name: 'example/project' }, sourceRefs: [{ source: 'rest-search', id: 'pr_merged:7' }] })
  store.update({ events: [first, merge], captures: [{
    source: 'rest-search', identity: 'pr:7:merged', kind: 'original', day: merge.localDate,
    capturedAt: '2026-12-20T12:00:00Z', record: { number: 7, title: 'Related PR opening and merge' }, events: [merge],
  }] })
  store.remove(first.id)
  const exported = new SnapshotStore(root).export({ from: '2026-11-30', to: '2026-11-30' })
  expect(exported.events).toEqual([merge])
  expect(exported.records).toEqual([])
  expect(store.validate().sources).toHaveLength(1)
})

it('keeps a removed provisional PR merge excluded when the official feed omits the PR author', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root)
  store.initialize()
  const provisional = opening({
    id: 'repo:example/project:pr_merged:7', type: 'pr_merged', repository: { name: 'example/project' },
    author: { id: 6011616, login: 'renanfranca' }, sourceRefs: [{ source: 'rest-search', id: 'pr_merged:7' }],
  })
  store.update({ events: [provisional] })
  store.remove(provisional.id)
  const numeric = opening({ ...provisional, id: 'repo:42:pr_merged:7', repository: { id: 42, name: 'example/project' },
    author: undefined, sourceRefs: [{ source: 'rest-events', id: '777' }] })
  expect(store.update({ events: [numeric] }).events).toEqual([])
})
