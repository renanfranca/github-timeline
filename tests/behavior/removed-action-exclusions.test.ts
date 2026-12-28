import { expect, it } from 'vitest'

import type { Snapshot } from '../../scripts/timeline/adapters/snapshot-store'
import { analysisHashes } from '../../scripts/timeline/analysis-export'
import {
  logicalHash,
  removalHashes,
  removedIdHash,
} from '../../scripts/timeline/known-events'
import { numberedOpening, unnumberedOpening } from '../fixtures/repository-actions'
import { evidence, initializedStore, patchManifest } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-exclusions-')
const idsOf = ({ events }: Snapshot): string[] => events.map((event) => event.id)

function exclude(root: string, exclusions: string[]): void {
  patchManifest(root, (manifest) => ({
    ...manifest,
    collector: { recentFrom: null, settled: {}, exclusions },
  }))
}

it('refuses to remove an action it does not know', () => {
  const store = initializedStore(temporaryRoot())

  expect(() => store.remove('unknown')).toThrow(
    'Unknown logical event ID; inspect the active monthly data and retry',
  )
})

it.each([
  ['logical', logicalHash],
  ['removed', removedIdHash],
])(
  'accepts the repeated removal of an action that only its %s hash remembers',
  (_, hashOf) => {
    const root = temporaryRoot()
    const store = initializedStore(root)
    const exclusions = [hashOf('repo:42:pr_opened:7')]
    exclude(root, exclusions)

    const repeated = store.update({ removeId: 'repo:42:pr_opened:7' })

    expect(repeated.manifest.collector.exclusions).toEqual(exclusions)
    expect(repeated.conflicts).toEqual([])
  },
)

it('gives the exclusion of an unnumbered action to the first numbered repository', () => {
  const store = initializedStore(temporaryRoot())
  store.update({ events: [unnumberedOpening()] })
  store.remove('repo:example/project:pr_opened:7')

  const bound = store.update({ events: [numberedOpening(42), unnumberedOpening()] })
  const other = store.update({ events: [numberedOpening(43)] })

  expect([idsOf(bound), bound.conflicts]).toEqual([[], []])
  expect(idsOf(other)).toEqual(['repo:43:pr_opened:7'])
  expect(bound.manifest.analysisExclusions).toEqual(
    expect.arrayContaining(analysisHashes(numberedOpening(42))),
  )
})

it('stores the exclusions in a stable order', () => {
  const store = initializedStore(temporaryRoot())
  store.update({ events: [1, 2, 3, 4].map((number) => numberedOpening(42, number)) })
  store.remove('repo:42:pr_opened:3')
  store.remove('repo:42:pr_opened:1')

  const { collector, analysisExclusions } = store.remove('repo:42:pr_opened:2').manifest

  expect(collector.exclusions).toEqual([...collector.exclusions].sort())
  expect(analysisExclusions).toEqual([...analysisExclusions].sort())
})

it('hides an active action once stored evidence completes an old exclusion', () => {
  const root = temporaryRoot()
  const store = initializedStore(root)
  const event = unnumberedOpening()
  store.update({ events: [numberedOpening(42)] })
  exclude(root, [logicalHash(event.id)])
  const stored = store.update({ captures: [evidence({ events: [event] })] })

  const completed = store.update({ gaps: [] })

  expect(idsOf(stored)).toEqual(['repo:42:pr_opened:7'])
  expect(idsOf(completed)).toEqual([])
  expect(completed.manifest.collector.exclusions).toEqual(removalHashes(event).sort())
})
