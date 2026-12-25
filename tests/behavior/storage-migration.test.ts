import { expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { digest, SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { coverageForMonth } from '../../src/timeline/dataset'
import { opening } from '../fixtures/activity'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-test-')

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
