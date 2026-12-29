import { expect, it } from 'vitest'

import { digest, SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { opening } from '../fixtures/activity'
import { evidence, initializedStore, patchManifest } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-removal-replay-')
const day = { from: '2026-11-30', to: '2026-11-30' }
const provisional = opening({
  id: 'repo:example/project:pr_opened:7',
  repository: { name: 'example/project' },
})
// The exact hashes of storage version 4, which predate corroborated bridges.
const oldExclusions = [
  digest('logical:' + provisional.id),
  digest(JSON.stringify(['example/project', 'pr_opened', 'rest-search', 'pr:7:opened'])),
].sort()

function storeWithOldRemoval() {
  const root = temporaryRoot()
  const store = initializedStore(root)
  const record = { number: 7, body: 'Original body' }
  const capture = evidence({ source: 'rest-search', record, events: [provisional] })
  const { sources } = store.update({ events: [provisional], captures: [capture] })
  store.remove(provisional.id)
  patchManifest(root, (manifest) => ({
    ...manifest,
    collector: { ...(manifest.collector as object), exclusions: oldExclusions },
  }))
  return { root, store, retained: sources[0].digest }
}

// The archive tells the removed action again, now with the number of its repository.
function replay(root: string) {
  const numeric = opening({ sourceRefs: [{ source: 'gharchive', id: '777' }] })
  const record = { id: '777', body: 'New original' }
  const again = evidence({
    source: 'gharchive',
    identity: '777',
    record,
    events: [numeric],
  })
  return new SnapshotStore(root).update({ events: [numeric], captures: [again] })
}

it('accepts the exclusions of an older storage version', () => {
  const { store } = storeWithOldRemoval()

  expect(store.validate().manifest.collector.exclusions).toEqual(oldExclusions)
})

it('recognizes an action removed by name when it returns with a number', () => {
  const { root, store, retained } = storeWithOldRemoval()

  const { events, manifest, sources } = replay(root)

  expect(events).toEqual([])
  expect(manifest.collector.exclusions).toEqual(expect.arrayContaining(oldExclusions))
  expect(sources.map((source) => source.digest)).toContain(retained)
  expect(sources).toHaveLength(2)
  expect(store.rebuild().events).toEqual([])
  expect(store.export(day).records).toEqual([])
})

const namedMerge = opening({
  id: 'repo:example/project:pr_merged:7',
  type: 'pr_merged',
  repository: { name: 'example/project' },
  author: { id: 6011616, login: 'renanfranca' },
  sourceRefs: [{ source: 'rest-search', id: 'pr_merged:7' }],
})

it('does not export the record of another action on a removed number, but keeps the action', () => {
  const root = temporaryRoot()
  const store = initializedStore(root)
  const first = opening()
  const record = { number: 7, title: 'Related PR opening and merge' }
  const capture = evidence({ source: 'rest-search', record, events: [namedMerge] })
  store.update({ events: [first, namedMerge], captures: [capture] })
  store.remove(first.id)

  const { events, records } = new SnapshotStore(root).export(day)

  expect(events).toEqual([namedMerge])
  expect(records).toEqual([])
  expect(store.validate().sources).toHaveLength(1)
})

it('keeps a removed provisional PR merge excluded when the official feed omits the PR author', () => {
  const store = initializedStore(temporaryRoot())
  store.update({ events: [namedMerge] })
  store.remove(namedMerge.id)
  const numeric = opening({
    ...namedMerge,
    id: 'repo:42:pr_merged:7',
    repository: { id: 42, name: 'example/project' },
    author: undefined,
    sourceRefs: [{ source: 'rest-events', id: '777' }],
  })

  expect(store.update({ events: [numeric] }).events).toEqual([])
})
