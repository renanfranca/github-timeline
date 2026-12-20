import { afterEach, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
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
