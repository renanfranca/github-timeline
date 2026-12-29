import { expect, it } from 'vitest'

import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { publicRepo } from '../fixtures/context-github-fakes'
import { reply } from '../fixtures/github-routes'
import {
  day,
  searchQueries,
  syncRouteClient,
  syncStore,
  watchEvent,
} from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-daily-synchronization-')

const at = (time: string) => ({ now: Date.parse(time) })

it('settles successful empty days independently and retries only pending daily work', async () => {
  const root = temporaryRoot()
  const store = syncStore(root)
  const refusing = syncRouteClient({ '/search/commits': reply(503) })

  const initial = await synchronize(
    store,
    refusing.client,
    'recent',
    at('2026-12-20T12:00:00Z'),
  )

  expect(initial.failed).toBe(true)
  expect(initial.snapshot.manifest.collector).toMatchObject({
    recentFrom: '2026-12-19',
    settled: { 'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }] },
  })
  expect(initial.snapshot.manifest.collector.settled['rest-search']).toBeUndefined()

  const { client, calls } = syncRouteClient()
  const recovered = await synchronize(
    new SnapshotStore(root),
    client,
    'recent',
    at('2026-12-20T18:00:00Z'),
  )

  expect(recovered.failed).toBe(false)
  expect(
    searchQueries(calls).some((query) =>
      query.includes('created:2026-12-19T03:00:00Z..2026-12-20T02:59:59Z'),
    ),
  ).toBe(true)
  expect(calls.some(({ path }) => path.endsWith('/events/public'))).toBe(false)
  expect(recovered.snapshot.manifest.recentThrough).toBe('2026-12-19')
})

it('asks for nothing about a settled day and only for the next one', async () => {
  const root = temporaryRoot()
  const store = syncStore(root)
  await synchronize(store, syncRouteClient().client, 'recent', at('2026-12-20T18:00:00Z'))
  const settled = syncRouteClient()
  await synchronize(
    new SnapshotStore(root),
    settled.client,
    'recent',
    at('2026-12-20T19:00:00Z'),
  )
  const { client, calls } = syncRouteClient()

  const next = await synchronize(store, client, 'recent', at('2026-12-21T12:00:00Z'))

  expect(settled.calls).toEqual([])
  expect(next.snapshot.manifest.collector.settled['rest-search']).toEqual([
    { from: '2026-12-19', to: '2026-12-20' },
  ])
  const created = searchQueries(calls).filter((query) => query.includes('created:'))
  expect(created).toHaveLength(2)
  expect(
    created.every((query) =>
      query.includes('2026-12-20T03:00:00Z..2026-12-21T02:59:59Z'),
    ),
  ).toBe(true)
})

it('reports unresolved conflicting official identity and leaves the affected day pending while preserving another successful source', async () => {
  const store = syncStore(temporaryRoot())
  const original = watchEvent('900', '2026-12-19T10:00:00Z')
  const conflict = watchEvent('900', '2026-12-20T10:00:00Z', {
    repo: { id: 43, name: 'example/other' },
  })
  const first = syncRouteClient({ '*/events/public': [original] })
  await synchronize(store, first.client, day('2026-12-19'), at('2026-12-20T12:00:00Z'))
  store.update({ recentFrom: '2026-12-20' })
  const { client } = syncRouteClient({
    '*/events/public': [conflict],
    '/repos/example/other': publicRepo(43, 'example/other'),
  })

  const result = await synchronize(store, client, 'recent', at('2026-12-21T18:00:00Z'))

  expect(result.failed).toBe(true)
  expect(result.snapshot.events.map((event) => event.repository.id)).toEqual([42])
  expect(result.snapshot.manifest.gaps).toContain('Unresolved event identity conflict')
  expect(result.snapshot.manifest.collector.settled['rest-events']).toEqual([
    { from: '2026-12-19', to: '2026-12-19' },
  ])
  expect(result.snapshot.manifest.collector.settled['rest-search']).toEqual([
    { from: '2026-12-19', to: '2026-12-20' },
  ])
})
