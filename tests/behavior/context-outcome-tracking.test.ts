import { expect, it } from 'vitest'

import type { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { repositoryHash } from '../../scripts/timeline/repository-identity'
import { logicalHash } from '../../scripts/timeline/known-events'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { evidence, initializedStore } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-context-outcomes-')
const checkedAt = '2026-12-20T12:00:00Z'

const pullRequest = (number: number, repository = 42): TimelineEvent =>
  opening({
    id: `repo:${repository}:pr_opened:${number}`,
    repository: { id: repository, name: `example/project-${repository}` },
    resource: { number },
    url: `https://github.com/example/project-${repository}/pull/${number}`,
    sourceRefs: [{ source: 'rest-search', id: `${repository}:${number}` }],
  })
const provisional = (number: number): TimelineEvent => ({
  ...pullRequest(number),
  id: `repo:example/project-42:pr_opened:${number}`,
  repository: { name: 'example/project-42' },
})
const keyOf = (event: TimelineEvent): string => logicalHash(event.id)
const placeOf = (event: TimelineEvent): string => repositoryHash(event.repository)

function storeWith(...events: TimelineEvent[]): SnapshotStore {
  const store = initializedStore(temporaryRoot())
  store.update({ events })
  return store
}

const events = Array.from({ length: 6 }, (_, index) => pullRequest(index + 1, 42 + index))
const keys = events.map(keyOf)
const places = events.map(placeOf)
const datesOf = (names: string[]): Record<string, string> =>
  Object.fromEntries(names.map((name) => [name, checkedAt]))
const descending = (names: string[]): string[] => [...names].sort().reverse()

it('records no context until something about it is known', () => {
  const { manifest } = storeWith(...events).read()

  expect(manifest).not.toHaveProperty('context')
})

it('stores every context outcome in a stable order', () => {
  const store = storeWith(...events)

  const { manifest } = store.update({
    context: {
      pending: descending(keys.slice(0, 3)),
      unavailable: datesOf(descending(keys.slice(3))),
      repositories: datesOf(descending(places.slice(3))),
      pendingRepositories: descending(places.slice(0, 3)),
    },
  })

  expect(manifest.context?.pending).toEqual(keys.slice(0, 3).sort())
  expect(Object.keys(manifest.context?.unavailable ?? {})).toEqual(keys.slice(3).sort())
  expect(Object.keys(manifest.context?.repositories ?? {})).toEqual(
    places.slice(3).sort(),
  )
  expect(manifest.context?.pendingRepositories).toEqual(places.slice(0, 3).sort())
})

it('keeps the earlier outcomes when an update adds others', () => {
  const store = storeWith(...events)
  const [first, second, third, fourth] = keys
  store.update({
    context: {
      pending: [first],
      unavailable: { [second]: checkedAt },
      repositories: { [places[0]]: checkedAt },
      pendingRepositories: [places[1]],
    },
  })

  const later = '2026-12-20T18:00:00Z'
  const { manifest } = store.update({
    context: {
      pending: [third],
      unavailable: { [second]: later, [fourth]: later },
      repositories: { [places[0]]: later },
      pendingRepositories: [places[2]],
    },
  })

  expect(manifest.context).toEqual({
    pending: [first, third].sort(),
    unavailable: { [second]: checkedAt, [fourth]: later },
    repositories: { [places[0]]: later },
    pendingRepositories: [places[1], places[2]].sort(),
  })
})

it('stops waiting for an action that was captured, is unavailable or was removed', () => {
  const store = storeWith(...events)
  store.update({ context: { pending: keys.slice(0, 4) } })

  store.update({ captures: [evidence({ events: [events[0]] })] })
  store.update({ context: { unavailable: { [keys[1]]: checkedAt } } })
  store.remove(events[2].id)

  expect(store.read().manifest.context?.pending).toEqual([keys[3]])
})

it('stops waiting for a repository that was settled or has no more actions', () => {
  const store = storeWith(...events)
  store.update({ context: { pendingRepositories: places.slice(0, 3) } })

  store.update({ context: { settledRepositories: [places[0]] } })
  store.remove(events[1].id)
  const waiting = store.read().manifest.context
  const { manifest } = store.update({ context: { settledRepositories: [places[2]] } })

  expect(waiting?.pendingRepositories).toEqual([places[2]])
  expect(manifest.context).not.toHaveProperty('pendingRepositories')
})

it('moves only the outcomes that existed when an action gets its official identity', () => {
  const [waiting, missing, plain] = [1, 2, 3].map(provisional)
  const store = storeWith(waiting, missing, plain)
  store.update({
    context: {
      pending: [keyOf(waiting)],
      unavailable: { [keyOf(missing)]: checkedAt },
    },
  })

  const official = [1, 2, 3].map((number) => pullRequest(number))
  const { manifest } = store.update({ events: official })

  expect(manifest.context).toEqual({
    pending: [keyOf(official[0])],
    unavailable: { [keyOf(official[1])]: checkedAt },
    repositories: {},
  })
})
