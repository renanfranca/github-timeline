import { expect, it } from 'vitest'

import type { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { syncRouteClient, syncStore } from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const tempRoot = temporaryRoots('timeline-sync-orch-')

const now = Date.parse('2026-12-20T12:00:00Z')

const forward = (lane: string) => ({
  recentFrom: '2026-11-25',
  settled: { [lane]: [{ from: '2026-11-25', to: '2026-12-19' }] },
})

const upToDate = {
  recentFrom: '2026-12-19',
  settled: {
    'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }],
    'rest-search': [{ from: '2026-11-01', to: '2026-12-19' }],
  },
}

// Runs a recent synchronization that may also recover history from October on.
async function withHistory(
  update: Parameters<SnapshotStore['update']>[0],
  retryAt = now,
) {
  const store = syncStore(tempRoot())
  store.update(update)
  const { client, calls } = syncRouteClient({}, { now: () => now, retryAt })
  const config = { enabled: 'true', from: '2026-10-01' }
  const { failed, snapshot } = await synchronize(store, client, 'recent', { now, config })
  const queries = calls
    .filter(({ path }) => path.startsWith('/search/'))
    .map(({ query }) => query)
  return { failed, queries, settled: snapshot.manifest.collector.settled }
}

it.each([
  {
    reason: 'Events days are pending',
    update: forward('rest-search'),
    month: '2026-11-01',
    floor: '2026-11-25',
  },
  {
    reason: 'Search days are pending',
    update: forward('rest-events'),
    month: '2026-11-01',
    floor: '2026-11-25',
  },
  {
    reason: 'GitHub asked to wait',
    update: upToDate,
    retryAt: now + 60_000,
    month: '2026-10',
    floor: '2026-11-01',
  },
])(
  'does not recover history while $reason',
  async ({ update, retryAt, month, floor }) => {
    const { failed, queries, settled } = await withHistory(update, retryAt)

    expect(failed).toBe(false)
    expect(queries.filter((query) => query.includes(month))).toEqual([])
    expect(settled['rest-search']?.filter(({ from }) => from < floor) ?? []).toEqual([])
    expect(
      settled['rest-events']?.filter(({ from }) => from < update.recentFrom) ?? [],
    ).toEqual([])
  },
)

it('recovers history as soon as the wait is over', async () => {
  const { failed, queries, settled } = await withHistory(upToDate, now)

  expect(failed).toBe(false)
  expect(queries.some((query) => query.includes('2026-10'))).toBe(true)
  expect(settled['rest-search']).toEqual([{ from: '2026-10-01', to: '2026-12-19' }])
})

it('marks rest-events missed on historical backfill only at or beyond the 30-day retention boundary', async () => {
  const boundary = Date.parse('2026-12-20T03:00:00Z')
  const storeWithin = syncStore(tempRoot())
  storeWithin.update({
    recentFrom: '2026-12-18',
    settled: {
      'rest-events': [{ from: '2026-12-18', to: '2026-12-18' }],
      'rest-search': [{ from: '2026-12-18', to: '2026-12-18' }],
    },
  })
  const within = await synchronize(storeWithin, syncRouteClient().client, 'recent', {
    now: boundary,
    config: { enabled: 'true', from: '2026-11-19' },
  })
  expect(within.failed).toBe(false)
  expect(within.snapshot.manifest.collector.settled['rest-search']).toEqual([
    { from: '2026-12-01', to: '2026-12-18' },
  ])
  expect(within.snapshot.manifest.collector.settled['rest-events']).toEqual([
    { from: '2026-12-18', to: '2026-12-18' },
  ])
  expect(
    within.snapshot.manifest.months
      .flatMap((m) => m.coverage)
      .some((c) => c.reasons.includes('events-missed-window')),
  ).toBe(false)

  const storeExpired = syncStore(tempRoot())
  storeExpired.update({
    recentFrom: '2026-12-18',
    settled: {
      'rest-events': [{ from: '2026-12-18', to: '2026-12-18' }],
      'rest-search': [{ from: '2026-11-20', to: '2026-12-18' }],
    },
  })
  const expired = await synchronize(storeExpired, syncRouteClient().client, 'recent', {
    now: boundary,
    config: { enabled: 'true', from: '2026-11-19' },
  })
  expect(expired.failed).toBe(false)
  expect(expired.snapshot.manifest.collector.settled['rest-events']).toEqual([
    { from: '2026-11-19', to: '2026-11-19' },
    { from: '2026-12-18', to: '2026-12-18' },
  ])
  expect(
    expired.snapshot.manifest.months.find((m) => m.month === '2026-11')?.coverage,
  ).toContainEqual({
    source: 'rest-events',
    from: '2026-11-19',
    to: '2026-11-19',
    status: 'partial',
    reasons: ['events-missed-window', 'events-retention-limit'],
  })
})
