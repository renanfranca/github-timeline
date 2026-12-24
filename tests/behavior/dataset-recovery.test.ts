import { afterEach, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { digest, SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { eligibleDay } from '../../src/timeline/calendar'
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
    storageVersion: 4, lastUpdated, collector: { recentFrom: '2026-12-20', settled: { 'rest-search': [{ from: '2026-11-20', to: '2026-12-19' }] }, exclusions: [] },
    window: { from: null, through: '2026-12-19' },
  })
  expect(migrated).not.toContain('visibility')
  expect(store.validate().events).toEqual([opening()])
  expect(readdirSync(join(store.root, 'objects')).map(name => [name, readFileSync(join(store.root, 'objects', name), 'utf8')])).toEqual(objects)
  const publicManifest = JSON.parse(readFileSync(join(root, 'docs/public/data/manifest.json'), 'utf8'))
  expect(Object.keys(publicManifest)).toEqual(['version', 'lastUpdated', 'window', 'recentThrough', 'months', 'gaps', 'repositories'])
  expect(publicManifest.version).toBe(2)
  expect(publicManifest.months[1].coverage).toHaveLength(1)
  expect(coverageForMonth(publicManifest.months[1].coverage, '2026-11-01', '2026-11-30')).toBe('partial')
  expect(coverageForMonth(publicManifest.months[2].coverage, '2026-10-01', '2026-10-31')).toBe('unimported')
  expect(JSON.parse(readFileSync(join(root, '.timeline-state/state.json'), 'utf8'))).toEqual({ retryAt: 12345 })
})

it.each([
  ['keeps a valid anonymous deadline', 67890, { retryAt: 12345, publicRetryAt: 67890 }],
  ['drops an invalid anonymous deadline', -1, { retryAt: 12345 }],
])('migrates the collector state and %s', async (_, publicRetryAt, expected) => {
  const root = temporaryRoot()
  new SnapshotStore(join(root, 'timeline-data')).initialize()
  mkdirSync(join(root, '.timeline-state'))
  writeFileSync(join(root, '.timeline-state/state.json'), JSON.stringify({ visibilityCursor: 'legacy', visibilityChecked: ['legacy'], retryAt: 12345, publicRetryAt }))
  const cli = join(process.cwd(), 'scripts/timeline/cli.ts')
  const tsx = join(process.cwd(), 'node_modules/tsx/dist/cli.mjs')

  await promisify(execFile)(process.execPath, [tsx, cli, 'migrate'], { cwd: root })

  expect(JSON.parse(readFileSync(join(root, '.timeline-state/state.json'), 'utf8'))).toEqual(expected)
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

it('migrates a version 2 checkpoint conservatively and preserves exclusions and object bytes', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root, () => '2026-12-20T13:59:20Z')
  store.initialize()
  const baseline = store.update({ events: [opening()], coverage: [
    { source: 'rest-search', from: '2026-11-01', to: '2026-12-20', status: 'consulted', reasons: ['search-index-and-default-branch-limits'] },
    { source: 'rest-events', from: '2026-12-01', to: '2026-12-20', status: 'partial', reasons: ['events-capacity-limit'] },
  ] }).manifest
  const { version, lastUpdated, months, gaps } = baseline
  writeFileSync(join(root, 'manifest.json'), JSON.stringify({
    version, lastUpdated, months, gaps, storageVersion: 2,
    collector: { checkpoints: { 'rest-search': '2026-12-20T03:00:00Z' }, exclusions: ['a'.repeat(64)] },
  }))
  const before = readdirSync(join(root, 'objects')).map(file => readFileSync(join(root, 'objects', file)))

  const migrated = store.migrate()
  expect(migrated.events).toEqual([opening()])
  expect(migrated.manifest.collector).toEqual({
    recentFrom: '2026-12-20', settled: { 'rest-search': [{ from: '2026-11-01', to: '2026-12-19' }] }, exclusions: ['a'.repeat(64)],
  })
  expect(migrated.manifest.months[0].coverage).toContainEqual({
    source: 'rest-search', from: '2026-12-20', to: '2026-12-20',
    status: 'partial', reasons: ['partial-day', 'search-index-and-default-branch-limits'],
  })
  expect(readdirSync(join(root, 'objects')).map(file => readFileSync(join(root, 'objects', file)))).toEqual(before)
  const bytes = readFileSync(join(root, 'manifest.json'))
  store.migrate()
  expect(readFileSync(join(root, 'manifest.json'))).toEqual(bytes)
})

it('projects only visible dates, verifies boundary digests and restores hidden rows from canonical storage', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root, () => '2026-12-20T13:00:00Z')
  store.initialize()
  const days = ['2026-11-30', '2026-12-01', '2026-12-15', '2026-12-19', '2026-12-20']
  const events = days.map((day, index) => opening({
    id: 'repo:42:pr_opened:' + (index + 1), resource: { number: index + 1 },
    timestamp: day + 'T12:00:00Z', localDate: day,
    sourceRefs: [{ source: 'rest-search', id: 'pr_opened:' + (index + 1) }],
  }))
  const original = store.update({ events, coverage: [
    { source: 'rest-search', from: '2026-11-01', to: '2026-12-20', status: 'consulted', reasons: [] },
  ] })
  store.update({ window: { from: '2026-12-15', through: '2026-12-19' } })
  const target = join(root, 'public')
  store.prepare(target)
  const manifest = JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf8'))
  expect(manifest.window).toEqual({ from: '2026-12-15', through: '2026-12-19' })
  expect(manifest.months).toHaveLength(1)
  expect(manifest.months[0]).toMatchObject({ month: '2026-12', count: 2, coverage: [
    { from: '2026-12-15', to: '2026-12-19', status: 'consulted' },
  ] })
  expect(readdirSync(join(target, '2026'))).toEqual(['2026-12.json'])
  const path = join(target, '2026/2026-12.json')
  const bytes = readFileSync(path)
  expect(JSON.parse(bytes.toString()).events.map((event: { localDate: string }) => event.localDate)).toEqual(['2026-12-19', '2026-12-15'])
  expect(store.validatePublic(target)).toMatch(/^[a-f0-9]{64}$/)
  expect(store.validate().manifest.months).toEqual(original.manifest.months)
  writeFileSync(path, bytes.toString() + ' ')
  expect(() => store.validatePublic(target)).toThrow()
  store.prepare(target)
  writeFileSync(join(target, '2026/2026-11.json'), '{}')
  expect(() => store.validatePublic(target)).toThrow()
  store.update({ window: { from: null, through: '2026-12-19' } })
  store.prepare(target)
  const november = JSON.parse(readFileSync(join(target, '2026/2026-11.json'), 'utf8'))
  const canonical = JSON.parse(readFileSync(join(root, 'objects', original.manifest.months[1].digest + '.json'), 'utf8'))
  expect(canonical.version).toBe(1)
  expect(november).toEqual({ ...canonical, version: 2 })
  expect(store.validate().events).toHaveLength(5)
  expect(store.validatePublic(target)).toMatch(/^[a-f0-9]{64}$/)
})

it('keeps valid noncanonical legacy object bytes when only the display window changes', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root)
  store.initialize()
  const initial = store.update({ events: [opening()] })
  const entry = initial.manifest.months[0]
  const old = join(root, 'objects', entry.digest + '.json')
  const bytes = JSON.stringify(JSON.parse(readFileSync(old, 'utf8')))
  const hash = digest(bytes)
  writeFileSync(join(root, 'objects', hash + '.json'), bytes)
  rmSync(old)
  writeFileSync(join(root, 'manifest.json'), JSON.stringify({
    ...initial.manifest, months: [{ ...entry, digest: hash }],
  }))
  const before = store.validate()
  const after = store.update({ window: { from: '2026-12-01', through: '2026-12-19' } })
  expect(after.manifest.months).toEqual(before.manifest.months)
  expect(readFileSync(join(root, 'objects', hash + '.json'), 'utf8')).toBe(bytes)
})

it('reports invalid history settings through the real CLI without replacing the last valid view', async () => {
  const root = temporaryRoot()
  const fixed = '2026-12-20T12:00:00Z'
  const store = new SnapshotStore(join(root, 'timeline-data'), () => fixed)
  store.initialize()
  const through = eligibleDay(fixed)
  const range = { from: through, to: through }
  const valid = store.update({
    recentFrom: through, settled: { 'rest-events': [range], 'rest-search': [range] },
    window: { from: '2013-11-22', through }, recentEligible: through,
  })
  const cli = join(process.cwd(), 'scripts/timeline/cli.ts')
  const tsx = join(process.cwd(), 'node_modules/tsx/dist/cli.mjs')
  const clockFile = join(root, 'clock.mjs')
  writeFileSync(clockFile, `Date.now = () => Date.parse('${fixed}')\nglobalThis.fetch = () => { throw new Error('Network forbidden in fixture') }\n`)
  const run = (enabled: string, from: string) => promisify(execFile)(process.execPath, ['--import', clockFile, tsx, cli, 'sync', '--recent'], {
    cwd: root, env: { ...process.env, NODE_OPTIONS: '--import=' + clockFile, TIMELINE_HISTORY_ENABLED: enabled, TIMELINE_HISTORY_FROM: from },
  })
  for (const [enabled, from, diagnostic] of [
    ['yes', '', 'TIMELINE_HISTORY_ENABLED'],
    ['true', '', 'TIMELINE_HISTORY_FROM'],
    ['false', '2013-11-21', 'TIMELINE_HISTORY_FROM'],
    ['false', '9999-12-31', 'TIMELINE_HISTORY_FROM'],
  ]) {
    await expect(run(enabled, from)).rejects.toMatchObject({ code: 3, stderr: expect.stringContaining(diagnostic) })
    expect(store.validate().manifest).toEqual(valid.manifest)
  }
  await run('false', '')
  expect(store.validate().manifest.window).toEqual({ from: null, through })
  expect(store.validate().manifest.collector).toEqual(valid.manifest.collector)
})

it('retains complete source records atomically, deduplicates captures and rejects corrupt evidence', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root, () => '2026-12-21T12:00:00Z')
  store.initialize()
  const record = { id: '900', payload: { body: 'Original text', labels: [{ name: 'feature' }], values: [null, false, 42.5] } }
  const capture = { source: 'rest-events' as const, identity: '900', day: '2026-11-30', capturedAt: '2026-12-21T12:00:00Z', kind: 'original' as const, record, events: [opening()] }

  expect(() => store.update({ events: [opening()], captures: [capture] }, () => { throw new Error('interrupted') })).toThrow('interrupted')
  expect(store.recover().sources).toEqual([])
  const first = store.update({ events: [opening()], captures: [capture] })
  expect(first.sources).toHaveLength(1)
  const repeated = store.update({ captures: [{ ...capture, capturedAt: '2026-12-22T12:00:00Z' }] })
  expect(repeated.manifest).toEqual(first.manifest)
  expect(repeated.sources[0].record).toEqual(record)
  const changed = store.update({ captures: [{ ...capture, record: { ...record, extra: true }, capturedAt: '2026-12-22T12:00:00Z' }] })
  expect(changed.sources).toHaveLength(2)
  const files = readdirSync(join(root, 'source-objects'))
  expect(files).toHaveLength(2)
  writeFileSync(join(root, 'source-objects', files[0]), '{}')
  expect(() => store.validate()).toThrow(/digest/i)
})

it('exports retained evidence by action date and excludes shared originals after removal without deleting them', async () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(join(root, 'timeline-data'))
  store.initialize()
  const first = opening()
  const second = opening({ id: 'repo:42:pr_merged:7', type: 'pr_merged' })
  const other = opening({ id: 'repo:42:pr_opened:8', resource: { number: 8 }, sourceRefs: [{ source: 'rest-search', id: 'pr_opened:8' }] })
  const capture = { source: 'rest-search' as const, identity: 'pr:7', day: '2026-11-30', capturedAt: '2026-12-21T12:00:00Z', kind: 'original' as const,
    record: { title: 'Shared PR', nested: { body: 'Complete text' } }, events: [first, second] }
  store.update({ events: [first, second, other], captures: [capture, { ...capture, identity: 'pr:8', record: { title: 'Other PR' }, events: [other] }] })
  const cli = join(process.cwd(), 'scripts/timeline/cli.ts')
  const tsx = join(process.cwd(), 'node_modules/tsx/dist/cli.mjs')
  const rejectNetwork = join(root, 'offline.mjs')
  writeFileSync(rejectNetwork, "globalThis.fetch = () => { throw new Error('Network forbidden') }\n")
  const run = (...args: string[]) => promisify(execFile)(process.execPath, [tsx, cli, ...args], { cwd: root, env: { ...process.env, NODE_OPTIONS: '--import=' + rejectNetwork } })
  const before = JSON.parse((await run('export', '--month', '2026-11')).stdout)
  expect(before.records.map((entry: { record: unknown }) => entry.record)).toContainEqual(capture.record)

  store.remove(first.id)
  await run('rebuild')
  const after = JSON.parse((await run('export', '--date', '2026-11-30')).stdout)
  expect(after.records.map((entry: { record: unknown }) => entry.record)).toEqual([{ title: 'Other PR' }])
  expect(after.events.map((event: { id: string }) => event.id).sort()).toEqual([second.id, other.id].sort())
  expect(store.validate().sources).toHaveLength(2)
  expect(store.validate().events.map(event => event.id).sort()).toEqual([second.id, other.id].sort())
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

it('moves the legacy evidence status onto a proved numeric identity in the same snapshot transaction', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root)
  store.initialize()
  const provisional = opening({ id: 'repo:example/project:pr_opened:7', repository: { name: 'example/project' } })
  const initial = store.update({ events: [provisional] })
  const { version, lastUpdated, window, recentThrough, months, gaps, collector } = initial.manifest
  writeFileSync(join(root, 'manifest.json'), JSON.stringify({ version, lastUpdated, window, recentThrough, months, gaps, collector, storageVersion: 3 }))
  store.migrate()
  const numeric = opening({ subject: 'Later subject', sourceRefs: [{ source: 'gharchive', id: '777' }] })
  const result = store.update({ events: [numeric], preserveExisting: true, captures: [{
    source: 'gharchive', identity: '777', kind: 'original', day: numeric.localDate, capturedAt: '2026-12-20T12:00:00Z',
    record: { id: '777', payload: { body: 'Complete original' } }, events: [numeric],
  }] })
  expect(result.events).toHaveLength(1)
  expect(result.events[0]).toMatchObject({ id: numeric.id, subject: provisional.subject, timestamp: provisional.timestamp })
  expect(result.manifest.legacySources).toEqual({ [digest('logical:' + numeric.id)]: 'recovered' })
  expect(new SnapshotStore(root).rebuild().events).toEqual(result.events)
  expect(store.export({ from: '2026-11-30', to: '2026-11-30' }).legacy).toEqual([{ id: numeric.id, status: 'recovered' }])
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
