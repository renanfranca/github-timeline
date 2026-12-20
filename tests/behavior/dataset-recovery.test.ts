import { afterEach, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { coverageForMonth } from '../../src/timeline/dataset'
import { opening } from '../fixtures/activity'

const roots: string[] = []
function temporaryRoot() {
  const root = mkdtempSync(join(tmpdir(), 'timeline-test-'))
  roots.push(root)
  return root
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

it('preserves the previous coherent snapshot across a staged write and makes repeated imports byte-identical', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root)
  store.initialize()
  store.update({ events: [opening()] })
  const before = readFileSync(join(root, 'manifest.json'), 'utf8')
  const objects = readdirSync(join(root, 'objects'))

  const next = opening({ id: 'other', timestamp: '2026-12-01T03:00:00Z', localDate: '2026-12-01', resource: { number: 8 } })
  expect(() => store.update({ events: [next] }, () => { throw new Error('interrupted') })).toThrow('interrupted')
  expect(readFileSync(join(root, 'manifest.json'), 'utf8')).toBe(before)
  store.recover()
  expect(readdirSync(join(root, 'objects'))).toEqual(objects)
  store.update({ events: [opening()] })
  expect(readFileSync(join(root, 'manifest.json'), 'utf8')).toBe(before)
  store.update({ events: [next] })
  expect(store.read().events.map(event => event.localDate)).toEqual(['2026-12-01', '2026-11-30'])
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
  writeFileSync(join(root, 'manifest.json'), JSON.stringify({ ...manifest, version: 2 }))
  expect(() => store.read()).toThrow()
})

it('recovers a committed correction that moved an event across months and removes obsolete objects', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root)
  store.initialize()
  store.update({ events: [opening()] })
  const correction = opening({ timestamp: '2026-12-01T03:00:00Z', localDate: '2026-12-01' })

  expect(() => store.update({ events: [correction] }, phase => {
    if (phase === 'committed') throw new Error('interrupted')
  })).toThrow('interrupted')
  expect(store.recover().manifest.months.map(month => [month.month, month.count])).toEqual([['2026-12', 1]])
  expect(readdirSync(join(root, 'objects'))).toHaveLength(1)
})

it('serializes actual competing processes and retains both independent changes', async () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root)
  store.initialize()
  const other = opening({ id: 'second', resource: { number: 8 }, sourceRefs: [{ source: 'rest-search', id: 'pr:8:opened' }], url: 'https://github.com/example/project/pull/8' })
  const program = "import { SnapshotStore } from './scripts/timeline/adapters/snapshot-store.ts'; new SnapshotStore(process.argv[1]).update({ events: [JSON.parse(process.argv[2])] })"
  const run = promisify(execFile)
  await Promise.all([
    run(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', program, root, JSON.stringify(opening())]),
    run(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', program, root, JSON.stringify(other)]),
  ])
  expect(store.validate().events.map(event => event.resource)).toEqual([{ number: 7 }, { number: 8 }])
})

it('replaces recovered source coverage without erasing unrelated intervals or another source', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root)
  store.initialize()
  store.update({ coverage: [
    { source: 'rest-events', from: '2026-11-01', to: '2026-11-05', status: 'partial', reasons: ['events-failed'] },
    { source: 'gharchive', from: '2026-11-01', to: '2026-11-30', status: 'consulted', reasons: [] },
  ] })
  store.update({ coverage: [{ source: 'rest-events', from: '2026-11-01', to: '2026-11-30', status: 'consulted', reasons: [] }] })
  const coverage = store.validate().manifest.months[0].coverage
  expect(coverage.map(record => [record.source, record.status, record.to])).toEqual([
    ['gharchive', 'consulted', '2026-11-30'], ['rest-events', 'consulted', '2026-11-30'],
  ])
})

it('migrates legacy coverage offline, preserving monthly bytes and projecting only acquisition data', async () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(join(root, 'timeline-data'), () => '2026-12-20T13:59:20Z')
  store.initialize()
  store.update({ events: [opening()], coverage: [
    { source: 'rest-search', from: '2026-11-20', to: '2026-11-30', status: 'consulted', reasons: [] },
    { source: 'rest-search', from: '2026-12-01', to: '2026-12-20', status: 'consulted', reasons: [] },
    { source: 'gharchive', from: '2026-10-01', to: '2026-10-31', status: 'consulted', reasons: [] },
  ] })
  const manifestPath = join(store.root, 'manifest.json')
  const { version, lastUpdated, months, gaps } = JSON.parse(readFileSync(manifestPath, 'utf8'))
  months[1].coverage.push({ source: 'visibility', from: '2026-11-01', to: '2026-11-30', status: 'consulted', reasons: [] })
  months[2].coverage = [{ source: 'visibility', from: '2026-10-01', to: '2026-10-31', status: 'consulted', reasons: [] }]
  mkdirSync(join(root, '.timeline-state'))
  writeFileSync(join(root, '.timeline-state/state.json'), JSON.stringify({ visibilityCursor: 'legacy', visibilityChecked: ['legacy'], retryAt: 12345 }))
  const legacy = JSON.stringify({ version, lastUpdated, months, gaps })
  writeFileSync(manifestPath, legacy)
  const objects = readdirSync(join(store.root, 'objects')).map(name => [name, readFileSync(join(store.root, 'objects', name), 'utf8')])
  const cli = join(process.cwd(), 'scripts/timeline/cli.ts')
  const tsx = join(process.cwd(), 'node_modules/tsx/dist/cli.mjs')
  const run = (command: string) => promisify(execFile)(process.execPath, [tsx, cli, command], { cwd: root })

  await expect(run('validate')).rejects.toThrow(/migrate/)
  expect(() => store.migrate(phase => {
    if (phase === 'staged') throw new Error('interrupted migration')
  })).toThrow('interrupted migration')
  expect(readFileSync(manifestPath, 'utf8')).toBe(legacy)
  await run('migrate')
  const migrated = readFileSync(manifestPath, 'utf8')
  await run('migrate')
  await run('prepare')

  expect(readFileSync(manifestPath, 'utf8')).toBe(migrated)
  expect(JSON.parse(migrated)).toMatchObject({
    storageVersion: 2, lastUpdated, collector: { checkpoints: { 'rest-search': '2026-12-20T03:00:00Z' }, exclusions: [] },
  })
  expect(migrated).not.toContain('visibility')
  expect(store.validate().events).toEqual([opening()])
  expect(readdirSync(join(store.root, 'objects')).map(name => [name, readFileSync(join(store.root, 'objects', name), 'utf8')])).toEqual(objects)
  const publicManifest = JSON.parse(readFileSync(join(root, 'docs/public/data/manifest.json'), 'utf8'))
  expect(Object.keys(publicManifest)).toEqual(['version', 'lastUpdated', 'months', 'gaps'])
  expect(publicManifest.months[1].coverage).toHaveLength(1)
  expect(coverageForMonth(publicManifest.months[1].coverage, '2026-11-01', '2026-11-30')).toBe('partial')
  expect(coverageForMonth(publicManifest.months[2].coverage, '2026-10-01', '2026-10-31')).toBe('unimported')
  expect(JSON.parse(readFileSync(join(root, '.timeline-state/state.json'), 'utf8'))).toEqual({ retryAt: 12345 })
})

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
