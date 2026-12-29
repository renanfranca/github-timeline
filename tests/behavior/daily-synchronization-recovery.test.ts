import { expect, it } from 'vitest'

import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { reply } from '../fixtures/github-routes'
import { searchQueries, syncRouteClient, syncStore } from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-daily-synchronization-')

const at = (time: string) => ({ now: Date.parse(time) })

it('collects the latest eligible day despite a failed day from the previous month', async () => {
  const store = syncStore(temporaryRoot())
  store.update({ recentFrom: '2026-12-31' })
  const refusingOld = { '/search/* 2026-12-31T03:00:00Z': reply(503) }
  const oldDay = '2026-12-31T03:00:00Z..2027-01-01T02:59:59Z'
  const first = await synchronize(
    store,
    syncRouteClient(refusingOld).client,
    'recent',
    at('2027-01-01T12:00:00Z'),
  )
  const { client, calls } = syncRouteClient(refusingOld)

  const next = await synchronize(store, client, 'recent', at('2027-01-02T12:00:00Z'))

  expect([first.failed, next.failed]).toEqual([true, true])
  expect(searchQueries(calls)[0]).toContain('2027-01-01T03:00:00Z..2027-01-02T02:59:59Z')
  expect(searchQueries(calls).some((query) => query.includes(oldDay))).toBe(true)
  expect(next.snapshot.manifest.collector.settled['rest-search']).toEqual([
    { from: '2027-01-01', to: '2027-01-01' },
  ])
  expect(calls.filter(({ path }) => path.endsWith('/events/public'))).toHaveLength(1)

  const recovering = syncRouteClient()
  const recovered = await synchronize(
    store,
    recovering.client,
    'recent',
    at('2027-01-03T12:00:00Z'),
  )

  expect(recovered.failed).toBe(false)
  expect(searchQueries(recovering.calls)[0]).toContain(
    '2027-01-02T03:00:00Z..2027-01-03T02:59:59Z',
  )
  expect(searchQueries(recovering.calls).some((query) => query.includes(oldDay))).toBe(
    true,
  )
  expect(recovered.snapshot.manifest.collector.settled['rest-search']).toEqual([
    { from: '2026-12-31', to: '2027-01-02' },
  ])
})

it('persists the first eligible anchor before transport failure and recovers the earlier day on the next morning', async () => {
  const root = temporaryRoot()
  const refusing = syncRouteClient({ '*': reply(503) })

  const failed = await synchronize(
    syncStore(root),
    refusing.client,
    'recent',
    at('2026-12-20T10:59:59Z'),
  )

  expect(failed.failed).toBe(true)
  expect(failed.snapshot.manifest.collector.recentFrom).toBe('2026-12-18')
  expect(failed.snapshot.manifest.collector.settled).toEqual({})

  const { client, calls } = syncRouteClient()
  const next = await synchronize(
    new SnapshotStore(root),
    client,
    'recent',
    at('2026-12-21T12:00:00Z'),
  )

  const queries = searchQueries(calls)
  expect(next.failed).toBe(false)
  expect(queries).toHaveLength(8)
  expect(
    queries
      .slice(0, 4)
      .every((query) => query.includes('2026-12-20T03:00:00Z..2026-12-21T02:59:59Z')),
  ).toBe(true)
  expect(
    queries
      .slice(4)
      .every((query) => query.includes('2026-12-18T03:00:00Z..2026-12-20T02:59:59Z')),
  ).toBe(true)
  expect(next.snapshot.manifest.recentThrough).toBe('2026-12-20')
})
