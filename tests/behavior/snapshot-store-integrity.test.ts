import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import {
  digest,
  type Snapshot,
  type SnapshotStore,
} from '../../scripts/timeline/adapters/snapshot-store'
import { removalHashes } from '../../scripts/timeline/known-events'
import { opening } from '../fixtures/activity'
import { initializedStore, patchManifest } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-store-integrity-')
const november = opening()
const december = opening({
  id: 'repo:42:pr_opened:8',
  resource: { number: 8 },
  timestamp: '2026-12-01T12:00:00Z',
  localDate: '2026-12-01',
  url: 'https://github.com/example/project/pull/8',
  sourceRefs: [{ source: 'rest-search', id: 'pr:8:opened' }],
})

function storeWith(...events: ReturnType<typeof opening>[]): {
  root: string
  store: SnapshotStore
  months: Snapshot['manifest']['months']
} {
  const root = temporaryRoot()
  const store = initializedStore(root)
  return { root, store, months: store.update({ events }).manifest.months }
}

it('rejects a month whose content does not match its digest', () => {
  const { root, store, months } = storeWith(november)
  writeFileSync(join(root, 'objects', months[0].digest + '.json'), '{}')

  expect(() => store.read()).toThrow(/Monthly digest mismatch/)
})

it('rejects a month with another number of actions', () => {
  const { root, store, months } = storeWith(november)
  patchManifest(root, (manifest) => ({
    ...manifest,
    months: [{ ...months[0], count: 2 }],
  }))

  expect(() => store.read()).toThrow(/Monthly manifest mismatch/)
})

it('rejects the same action in two months', () => {
  const { root, store, months } = storeWith(november, december)
  const { timestamp, localDate } = december
  const events = [{ ...november, timestamp, localDate }]
  const bytes = JSON.stringify({ version: 1, month: '2026-12', events })
  writeFileSync(join(root, 'objects', digest(bytes) + '.json'), bytes)
  const repeated = { ...months[0], digest: digest(bytes), count: 1 }
  patchManifest(root, (manifest) => ({ ...manifest, months: [repeated, months[1]] }))

  expect(() => store.read()).toThrow(/Duplicate event ID across months/)
})

it('rejects a removed action that is still among the active ones', () => {
  const { root, store } = storeWith(november)
  patchManifest(root, (manifest) => ({
    ...manifest,
    collector: {
      ...(manifest.collector as object),
      exclusions: [...removalHashes(november)].sort(),
    },
  }))

  expect(() => store.read()).toThrow(/Excluded event present in active snapshot/)
})

it('rejects months out of order', () => {
  const { root, store, months } = storeWith(november, december)
  patchManifest(root, (manifest) => ({ ...manifest, months: [...months].reverse() }))

  expect(() => store.read()).toThrow(/Manifest months out of order/)
})

it('reads around an unreferenced object, refuses to validate it and removes it on recovery', () => {
  const { root, store } = storeWith(november)
  writeFileSync(join(root, 'objects', 'orphan.json'), '{}')

  expect(() => store.read()).not.toThrow()
  expect(() => store.validate()).toThrow(/Unreferenced snapshot objects/)
  store.recover()
  expect(() => store.validate()).not.toThrow()
})
