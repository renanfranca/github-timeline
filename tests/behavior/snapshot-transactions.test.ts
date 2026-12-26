import { expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { digest, SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { opening } from '../fixtures/activity'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-test-')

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

it('initializes storageVersion 5 without legacy fields and rejects legacy or strict-schema manifests', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root)
  store.initialize()
  const manifestPath = join(root, 'manifest.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))

  expect(manifest.storageVersion).toBe(5)
  expect('legacySources' in manifest).toBe(false)
  expect('legacyAttempts' in manifest).toBe(false)
  expect('legacyRecovery' in manifest).toBe(false)

  for (const version of [4, 3]) {
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, storageVersion: version }))
    expect(() => store.read()).toThrow(/Unsupported storage version/)
    expect(() => store.validate()).toThrow(/Unsupported storage version/)
  }

  writeFileSync(manifestPath, JSON.stringify({ ...manifest, legacySources: {} }))
  expect(() => store.read()).toThrow()
  expect(() => store.validate()).toThrow()
})

it('keeps valid noncanonical monthly object bytes when only the display window changes', () => {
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

it('rejects the retired migrate CLI command without listing it in usage', async () => {
  const root = temporaryRoot()
  const cli = join(process.cwd(), 'scripts/timeline/cli.ts')
  const tsx = join(process.cwd(), 'node_modules/tsx/dist/cli.mjs')
  const run = promisify(execFile)

  const failure = await run(process.execPath, [tsx, cli, 'migrate'], { cwd: root }).catch((error: { code: number; stderr: string }) => error)

  expect(failure).toMatchObject({ code: 1 })
  if ('stderr' in failure) {
    expect(failure.stderr).toContain('Expected validate, validate-public, prepare, query, import, sync, context, export, rebuild, or remove')
    expect(failure.stderr).not.toContain('migrate')
  }
})
