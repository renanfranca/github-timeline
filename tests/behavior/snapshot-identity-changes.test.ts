import { join } from 'node:path'

import { expect, it } from 'vitest'

import { logicalHash } from '../../scripts/timeline/known-events'
import type { TimelineEvent } from '../../src/timeline/events'
import { read } from '../fixtures/context-store'
import { numberedOpening, unnumberedOpening } from '../fixtures/repository-actions'
import { initializedStore } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-identity-changes-')
// The same action of a repository, as the archive tells it.
const archived = (repository: number): TimelineEvent => ({
  ...numberedOpening(repository),
  sourceRefs: [{ source: 'gharchive', id: String(repository) }],
})
const november = { from: '2026-11-01', to: '2026-11-30' }

// Two repositories may be the one whose action was removed when it had only a name.
function ambiguousRemoval() {
  const root = temporaryRoot()
  const store = initializedStore(root)
  const unnumbered = unnumberedOpening()
  store.update({ events: [unnumbered] })
  store.remove(unnumbered.id)
  const { exclusions } = store.validate().manifest.collector
  const result = store.update({
    events: [archived(42), archived(43)],
    coverage: [{ source: 'gharchive', ...november, status: 'consulted', reasons: [] }],
    settled: { gharchive: [november] },
  })
  return { root, store, exclusions, result }
}

it('publishes neither action when a removed one may belong to two repositories', () => {
  const { exclusions, result } = ambiguousRemoval()

  expect(result.conflicts).toContain('Ambiguous excluded repository identity')
  expect(result.events).toEqual([])
  expect(result.manifest.collector.exclusions).toEqual(exclusions)
})

it('leaves the period of an identity conflict unsettled and says so in public', () => {
  const { root, store, result } = ambiguousRemoval()
  const target = join(root, 'public')

  store.prepare(target)

  expect(result.manifest.collector.settled.gharchive).toBeUndefined()
  expect(result.manifest.months[0].coverage).toContainEqual({
    source: 'gharchive',
    ...november,
    status: 'partial',
    reasons: ['identity-conflict'],
  })
  const gap = 'Unresolved event identity conflict'
  expect(result.manifest.gaps).toContain(gap)
  expect(read(target, 'manifest.json').gaps).toContain(gap)
})

it('keeps the context outcomes of actions that receive the number of their repository', () => {
  const store = initializedStore(temporaryRoot())
  const [pending, unavailable] = [unnumberedOpening(7), unnumberedOpening(8)]
  store.update({ events: [pending, unavailable] })
  store.update({
    context: {
      pending: [logicalHash(pending.id)],
      unavailable: { [logicalHash(unavailable.id)]: '2026-12-20T12:00:00Z' },
    },
  })

  const { events, manifest } = store.update({
    events: [numberedOpening(42, 7), numberedOpening(42, 8)],
  })

  expect(events.map((event) => event.id).sort()).toEqual([
    'repo:42:pr_opened:7',
    'repo:42:pr_opened:8',
  ])
  expect(manifest.context?.pending).toEqual([logicalHash('repo:42:pr_opened:7')])
  expect(manifest.context?.unavailable).toEqual({
    [logicalHash('repo:42:pr_opened:8')]: '2026-12-20T12:00:00Z',
  })
})
