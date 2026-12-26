import { expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-test-')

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

it('exports four keys without legacy status and preserves later-recovery captures and capture-less events across rebuild', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root, () => '2026-12-21T12:00:00Z')
  store.initialize()
  const recovered = opening()
  const capture = {
    source: 'rest-search' as const,
    identity: '/repos/example/project/pulls/7',
    day: '2026-11-30',
    capturedAt: '2026-12-21T12:00:00Z',
    kind: 'later-recovery' as const,
    record: { number: 7, title: 'Recovered PR' },
    events: [recovered],
  }
  const star = opening({
    id: 'event:999',
    type: 'star',
    resource: {},
    subject: 'Starred example/project',
    url: 'https://github.com/example/project',
    sourceRefs: [{ source: 'rest-events', id: '999' }],
  } as Partial<TimelineEvent>)

  store.update({ events: [recovered, star], captures: [capture] })
  store.validate()
  const rebuilt = store.rebuild()
  const exported = store.export({ from: '2026-11-30', to: '2026-11-30' })

  expect(rebuilt.events.map(event => event.id).sort()).toEqual([recovered.id, star.id].sort())
  expect(Object.keys(exported).sort()).toEqual(['events', 'from', 'records', 'to'])
  expect(exported.events.map(event => event.id).sort()).toEqual([recovered.id, star.id].sort())
  expect(exported.records).toHaveLength(1)
  expect(exported.records[0].provenance).toEqual([
    expect.objectContaining({ kind: 'later-recovery', logicalIds: [recovered.id] }),
  ])
})
