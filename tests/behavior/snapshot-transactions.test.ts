import { execFile } from 'node:child_process'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { expect, it } from 'vitest'

import { digest } from '../../scripts/timeline/adapters/snapshot-store'
import { opening } from '../fixtures/activity'
import {
  initializedStore,
  interruptedAt,
  patchManifest,
} from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'
import { timelineCommand } from '../fixtures/timeline-command'

const temporaryRoot = temporaryRoots('timeline-transactions-')
const december = { timestamp: '2026-12-01T03:00:00Z', localDate: '2026-12-01' }
const next = opening({ id: 'other', ...december, resource: { number: 8 } })

function storeWithOpening() {
  const root = temporaryRoot()
  const store = initializedStore(root)
  const stored = store.update({ events: [opening()] })
  return {
    root,
    store,
    stored,
    manifest: () => readFileSync(join(root, 'manifest.json'), 'utf8'),
    objects: () => readdirSync(join(root, 'objects')),
  }
}

it('keeps the previous snapshot when a write is interrupted', () => {
  const { store, manifest, objects } = storeWithOpening()
  const before = { manifest: manifest(), objects: objects() }

  expect(() => store.update({ events: [next] }, interruptedAt('staged'))).toThrow(
    'interrupted',
  )

  expect(manifest()).toBe(before.manifest)
  store.recover()
  expect(objects()).toEqual(before.objects)
})

it('changes no byte when the same action arrives again', () => {
  const { store, manifest } = storeWithOpening()
  const before = manifest()

  store.update({ events: [opening()] })

  expect(manifest()).toBe(before)
})

it('lists the newest action first', () => {
  const { store } = storeWithOpening()

  store.update({ events: [next] })

  expect(store.read().events.map((event) => event.localDate)).toEqual([
    '2026-12-01',
    '2026-11-30',
  ])
})

it('recovers a committed correction that moved an event across months and removes obsolete objects', () => {
  const { store, objects } = storeWithOpening()
  const correction = opening(december)

  expect(() =>
    store.update({ events: [correction] }, interruptedAt('committed')),
  ).toThrow('interrupted')

  const { months } = store.recover().manifest
  expect(months.map(({ month, count }) => [month, count])).toEqual([['2026-12', 1]])
  expect(objects()).toHaveLength(1)
})

it('serializes actual competing processes and retains both independent changes', async () => {
  const root = temporaryRoot()
  const store = initializedStore(root)
  const other = opening({
    id: 'second',
    resource: { number: 8 },
    sourceRefs: [{ source: 'rest-search', id: 'pr:8:opened' }],
    url: 'https://github.com/example/project/pull/8',
  })
  const program =
    "import { SnapshotStore } from './scripts/timeline/adapters/snapshot-store.ts'; new SnapshotStore(process.argv[1]).update({ events: [JSON.parse(process.argv[2])] })"
  const script = ['--import', 'tsx', '--input-type=module', '-e', program, root]
  const add = (event: object) =>
    promisify(execFile)(process.execPath, [...script, JSON.stringify(event)])

  await Promise.all([add(opening()), add(other)])

  expect(store.validate().events.map((event) => event.resource)).toEqual([
    { number: 7 },
    { number: 8 },
  ])
})

it('initializes the current storage version without fields of older versions', () => {
  const root = temporaryRoot()

  const { manifest } = initializedStore(root).read()

  expect(manifest.storageVersion).toBe(5)
  expect(Object.keys(manifest).filter((name) => name.startsWith('legacy'))).toEqual([])
})

it.each<[string, Record<string, unknown>, RegExp]>([
  ['storage version 4', { storageVersion: 4 }, /Unsupported storage version/],
  ['storage version 3', { storageVersion: 3 }, /Unsupported storage version/],
  ['another public version', { version: 2 }, /version/],
  ['a field of an older version', { legacySources: {} }, /legacySources/],
])('rejects a manifest with %s', (_, fields, message) => {
  const { root, store } = storeWithOpening()
  patchManifest(root, (manifest) => ({ ...manifest, ...fields }))

  expect(() => store.read()).toThrow(message)
  expect(() => store.validate()).toThrow(message)
})

// The month has the same content as the canonical one, written without spaces.
function storeWithCompactMonth() {
  const { root, store, stored } = storeWithOpening()
  const [entry] = stored.manifest.months
  const fileOf = (hash: string) => join(root, 'objects', hash + '.json')
  const bytes = JSON.stringify(JSON.parse(readFileSync(fileOf(entry.digest), 'utf8')))
  const months = [{ ...entry, digest: digest(bytes) }]
  writeFileSync(fileOf(months[0].digest), bytes)
  rmSync(fileOf(entry.digest))
  patchManifest(root, (manifest) => ({ ...manifest, months }))
  return { store, months, bytes, file: fileOf(months[0].digest) }
}

it('keeps valid noncanonical monthly object bytes when only the display window changes', () => {
  const { store, months, bytes, file } = storeWithCompactMonth()

  const after = store.update({ window: { from: '2026-12-01', through: '2026-12-19' } })

  expect(after.manifest.months).toEqual(months)
  expect(readFileSync(file, 'utf8')).toBe(bytes)
})

it('rejects the retired migrate CLI command without listing it in usage', async () => {
  const failure = await timelineCommand(temporaryRoot())('migrate').catch(
    (error: unknown) => error,
  )

  const usage =
    'Expected validate, validate-public, prepare, query, import, sync, context, export, rebuild, or remove'
  expect(failure).toMatchObject({ code: 1, stderr: expect.stringContaining(usage) })
  expect((failure as { stderr: string }).stderr).not.toContain('migrate')
})
