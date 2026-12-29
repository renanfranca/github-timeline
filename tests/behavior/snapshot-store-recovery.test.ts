import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { digest, SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { prepareSnapshotUpdate } from '../../scripts/timeline/adapters/snapshot-update'
import { SourceStore } from '../../scripts/timeline/adapters/source-store'
import { atomicWrite } from '../../scripts/timeline/adapters/stored-files'
import { opening } from '../fixtures/activity'
import { evidence, initializedStore, patchManifest } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const searchPath = process.env.PATH
afterEach(() => {
  process.env.PATH = searchPath
})
const temporaryRoot = temporaryRoots('timeline-store-recovery-')

function storeWithAction(root = join(temporaryRoot(), 'data')): SnapshotStore {
  const store = initializedStore(root)
  const events = [opening()]
  store.update({ events, captures: [evidence({ events })] })
  return store
}

it('refuses to touch the snapshot when the lock command is missing', () => {
  const store = storeWithAction()
  process.env.PATH = ''

  expect(() => store.read()).toThrow(
    'Cannot acquire snapshot lock; retry when the writer exits (util-linux flock required)',
  )
})

it('keeps the stored actions when it is initialized again', () => {
  const store = storeWithAction()

  store.initialize()

  expect(store.validate().events).toEqual([opening()])
})

it('discards the leftovers of an interrupted write', () => {
  const store = storeWithAction()
  const kept = readdirSync(store.root)
  writeFileSync(join(store.root, 'manifest.json.1.tmp'), '{')

  store.recover()

  expect(readdirSync(store.root)).toEqual(kept)
})

it('replaces a damaged leftover that has the name of a new record', () => {
  const store = initializedStore(temporaryRoot())
  const directory = join(store.root, 'source-objects')
  mkdirSync(directory)
  writeFileSync(join(directory, digest('{"id":"900"}\n') + '.json'), 'damaged')

  const { sources } = store.update({ captures: [evidence()] })

  expect(sources[0].record).toEqual({ id: '900' })
})

it('stages no manifest over evidence that the disk did not keep intact', () => {
  const root = temporaryRoot()
  const clock = (): string => '2026-12-20T13:00:00Z'
  const previous = initializedStore(root).read()
  const sourceStore = new SourceStore(root, (path, bytes) =>
    atomicWrite(path, bytes.slice(1)),
  )
  const update = { captures: [evidence()] }
  const objectsPath = join(root, 'objects')

  expect(() =>
    prepareSnapshotUpdate({ previous, update, objectsPath, sourceStore, clock }),
  ).toThrow('Source digest mismatch')
})

it('rebuilds from the stored records an action that the months lost', () => {
  const store = storeWithAction()
  patchManifest(store.root, (manifest) => ({ ...manifest, months: [] }))

  expect(store.read().events).toEqual([])
  expect(store.rebuild().events).toEqual([opening()])
})

it('exports and checks publication only from a store without unknown files', () => {
  const store = storeWithAction()
  const target = join(store.root, '..', 'public')
  const orphan = join(store.root, 'objects', 'orphan.json')
  const day = { from: '2026-11-30', to: '2026-11-30' }
  store.prepare(target)
  writeFileSync(orphan, '{}')

  expect(() => store.export(day)).toThrow('Unreferenced snapshot objects')
  expect(() => store.validatePublic(target)).toThrow('Unreferenced snapshot objects')
  store.prepare(target)

  expect(store.export(day).events).toEqual([opening()])
  expect(store.validatePublic(target)).toMatch(/^[a-f0-9]{64}$/)
})

it.each([
  ['an unknown folder', '20', (path: string) => mkdirSync(path)],
  ['a folder in the place of a file', 'other.json', (path: string) => mkdirSync(path)],
  [
    'a link in the place of a file',
    'manifest.json',
    (path: string) => {
      renameSync(path, path + '.real')
      renameSync(path + '.real', join(path, '..', '..', 'real.json'))
      symlinkSync(join(path, '..', '..', 'real.json'), path)
    },
  ],
])('refuses public data with %s', (_, name, change) => {
  const store = storeWithAction()
  const target = join(store.root, '..', 'public')
  store.prepare(target)
  change(join(target, name))

  expect(() => store.validatePublic(target)).toThrow(
    'Unexpected public data asset: ' + name,
  )
})

it('leaves no half prepared copy when the published data cannot be replaced', () => {
  const store = storeWithAction()
  const folder = join(store.root, '..')
  const locked = join(folder, 'public', 'locked')
  mkdirSync(locked, { recursive: true })
  writeFileSync(join(locked, 'file'), '')
  chmodSync(locked, 0o555)

  expect(() => store.prepare(join(folder, 'public'))).toThrow()
  chmodSync(locked, 0o755)

  expect(readdirSync(folder).sort()).toEqual(['data', 'public'])
})

it('keeps the time of the last change when nothing succeeded or changed', () => {
  const times = ['01', '02', '03', '04'].map((day) => `2026-12-${day}T00:00:00Z`)
  const root = temporaryRoot()
  initializedStore(root)
  const store = new SnapshotStore(root, () => times.shift()!)
  const change = (update: Parameters<SnapshotStore['update']>[0]): string | null =>
    store.update(update).manifest.lastUpdated

  expect([
    change({ events: [opening()] }),
    change({ gaps: ['one'], successful: false }),
    change({ gaps: ['one'] }),
    change({ gaps: ['two'], successful: true }),
  ]).toEqual([
    '2026-12-01T00:00:00Z',
    '2026-12-01T00:00:00Z',
    '2026-12-01T00:00:00Z',
    '2026-12-02T00:00:00Z',
  ])
  expect(readFileSync(join(root, 'manifest.json'), 'utf8')).toContain('two')
})
