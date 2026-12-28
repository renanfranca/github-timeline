import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import type { Snapshot } from '../../scripts/timeline/adapters/snapshot-store'
import { numberedOpening, unnumberedOpening } from '../fixtures/repository-actions'
import {
  evidence,
  initializedStore,
  patchManifest,
  rewriteIndex,
} from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-association-')
const unnumbered = unnumberedOpening()
const both = [numberedOpening(42), numberedOpening(43)]
const associations = ({ sources }: Snapshot): unknown[] =>
  sources.map(({ identity, events, retryable, suppressed }) => [
    identity,
    events.map((event) => event.id),
    { retryable, suppressed },
  ])

it('keeps a record to retry when its action may belong to two repositories', () => {
  const store = initializedStore(temporaryRoot())
  store.update({ events: both })

  const result = store.update({ captures: [evidence({ events: [unnumbered] })] })

  expect(associations(result)).toEqual([
    ['900', [], { retryable: true, suppressed: undefined }],
  ])
})

it('associates a record with the exact action among others that resemble it', () => {
  const store = initializedStore(temporaryRoot())
  store.update({ events: [unnumbered] })
  store.update({ events: both })

  const result = store.update({
    captures: [
      evidence({ identity: '1', events: [unnumbered] }),
      evidence({ identity: '2', events: [both[0]] }),
    ],
  })

  const settled = { retryable: undefined, suppressed: undefined }
  expect(associations(result)).toEqual([
    ['1', [unnumbered.id], settled],
    ['2', [both[0].id], settled],
  ])
})

it('reports an identity conflict only when an update brings it', () => {
  const store = initializedStore(temporaryRoot())
  store.update({ events: [unnumbered] })

  const conflicting = store.update({ events: both, gaps: ['zebra', 'alpha'] })
  const later = store.update({ gaps: [] })

  expect(conflicting.conflicts).toEqual([unnumbered.id])
  expect(conflicting.manifest.gaps).toEqual([
    'Unresolved event identity conflict',
    'alpha',
    'zebra',
  ])
  expect([later.conflicts, later.manifest.gaps]).toEqual([[], []])
})

it('keeps the action of a record that arrives after its removal, but marks it', () => {
  const store = initializedStore(temporaryRoot())
  const [removed, active] = [numberedOpening(42, 7), numberedOpening(42, 8)]
  store.update({ events: [removed, active] })
  store.remove(removed.id)

  const result = store.update({ captures: [evidence({ events: [active, removed] })] })

  expect(associations(result)).toEqual([
    ['900', [active.id, removed.id], { retryable: undefined, suppressed: true }],
  ])
})

it('gives stored records the official number their action received later', () => {
  const store = initializedStore(temporaryRoot())
  store.update({
    events: [unnumbered],
    captures: [evidence({ events: [unnumbered] })],
  })

  const { sources } = store.update({ events: [both[0]] })

  expect(sources[0].events.map(({ id, repository }) => [id, repository.id])).toEqual([
    ['repo:42:pr_opened:7', 42],
  ])
})

it('leaves the stored files alone when an update does not concern them', () => {
  const root = temporaryRoot()
  const store = initializedStore(root)
  const stored = store.update({
    events: [both[0]],
    captures: [evidence({ events: [both[0]] })],
  })
  rewriteIndex(root, stored, (entries) => entries)
  patchManifest(root, (manifest) => manifest)
  const before = readFileSync(join(root, 'manifest.json'), 'utf8')

  store.update({ events: [both[0]] })
  const unchanged = readFileSync(join(root, 'manifest.json'), 'utf8')
  const later = store.update({ window: { from: '2026-11-01', through: null } })

  expect(unchanged).toBe(before)
  expect(later.manifest.sourceIndexes).toEqual(
    (JSON.parse(before) as Snapshot['manifest']).sourceIndexes,
  )
})
