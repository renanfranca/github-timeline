import { expect, it } from 'vitest'
import { synchronize } from '../../scripts/timeline/synchronize'
import { json } from '../fixtures/public-activity'
import { temporaryRoots } from '../fixtures/temporary-roots'
import { commitHit, day, pushEvent, searchBody, syncRouteClient, syncStore } from '../fixtures/sync-harness'

const tempRoot = temporaryRoots('timeline-sync-orch-')

it.each([
  ['non-retryable rest-events', 'rest-events' as const, false, false],
  ['retryable rest-events', 'rest-events' as const, true, true],
  ['non-retryable gharchive', 'gharchive' as const, false, true],
])('controls PushEvent compare reuse for %s capture', async (_, source, retryable, expectedCompare) => {
  const push = pushEvent('501', '2026-12-19T12:00:00Z')
  const store = syncStore(tempRoot())
  store.update({
    captures: [{
      source, kind: 'original', identity: '501', day: '2026-12-19',
      capturedAt: '2026-12-19T13:00:00Z', events: [], record: push,
      ...(retryable ? { retryable: true } : {}),
    }],
  })
  const comparePath = `/repos/example/project/compare/${'1'.repeat(40)}...${'2'.repeat(40)}`
  const { client, calls } = syncRouteClient(url => {
    if (url.pathname.endsWith('/events/public')) return json([push])
    if (url.pathname === comparePath) {
      return json({ status: 'ahead', total_commits: 1, commits: [commitHit('2'.repeat(40), '2026-12-19T11:55:00Z')] })
    }
  })

  const result = await synchronize(store, client, day('2026-12-19'), {}, Date.parse('2026-12-20T12:00:00Z'))

  expect(result.failed).toBe(false)
  expect(calls.some(c => c.path.includes('/compare/'))).toBe(expectedCompare)
  if (expectedCompare) {
    expect(result.snapshot.events.map(e => e.id)).toContain('repo:42:commit:' + '2'.repeat(40))
  }
})

it.each([
  { label: 'rest-events forward work still pending', recentFrom: '2026-11-25', settled: { 'rest-search': [{ from: '2026-11-25', to: '2026-12-19' }] }, retryOffset: 0, targetPrefix: '2026-11-01', shouldBackfill: false },
  { label: 'rest-search forward work still pending', recentFrom: '2026-11-25', settled: { 'rest-events': [{ from: '2026-11-25', to: '2026-12-19' }] }, retryOffset: 0, targetPrefix: '2026-11-01', shouldBackfill: false },
  { label: 'client retryAt is in the future', recentFrom: '2026-12-19', settled: { 'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }], 'rest-search': [{ from: '2026-11-01', to: '2026-12-19' }] }, retryOffset: 60000, targetPrefix: '2026-10', shouldBackfill: false },
  { label: 'client retryAt equals now', recentFrom: '2026-12-19', settled: { 'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }], 'rest-search': [{ from: '2026-11-01', to: '2026-12-19' }] }, retryOffset: 0, targetPrefix: '2026-10', shouldBackfill: true },
])('gates historical backfill when $label', async ({ recentFrom, settled, retryOffset, targetPrefix, shouldBackfill }) => {
  const now = Date.parse('2026-12-20T12:00:00Z')
  const store = syncStore(tempRoot())
  store.update({ recentFrom, settled })
  const { client, calls } = syncRouteClient(
    url => url.pathname.startsWith('/search/') ? json(searchBody()) : undefined,
    { now: () => now, retryAt: retryOffset > 0 ? now + retryOffset : now },
  )

  const result = await synchronize(store, client, 'recent', {}, now, { enabled: 'true', from: '2026-10-01' })

  expect(result.failed).toBe(false)
  const historyQueries = calls.filter(c => c.path.startsWith('/search/') && c.query.includes(targetPrefix))
  if (shouldBackfill) {
    expect(historyQueries.length).toBeGreaterThan(0)
    expect(result.snapshot.manifest.collector.settled['rest-search']).toEqual([{ from: '2026-10-01', to: '2026-12-19' }])
  } else {
    expect(historyQueries).toEqual([])
    const searchFloor = settled['rest-search']?.[0]?.from ?? recentFrom
    expect(result.snapshot.manifest.collector.settled['rest-search']?.some(r => r.from < searchFloor)).not.toBe(true)
    expect(result.snapshot.manifest.collector.settled['rest-events']?.some(r => r.from < recentFrom)).not.toBe(true)
  }
})

it('marks rest-events missed on historical backfill only at or beyond the 30-day retention boundary', async () => {
  const now = Date.parse('2026-12-20T03:00:00Z')
  const storeWithin = syncStore(tempRoot())
  storeWithin.update({
    recentFrom: '2026-12-18',
    settled: {
      'rest-events': [{ from: '2026-12-18', to: '2026-12-18' }],
      'rest-search': [{ from: '2026-12-18', to: '2026-12-18' }],
    },
  })
  const within = await synchronize(storeWithin, syncRouteClient().client, 'recent', {}, now, { enabled: 'true', from: '2026-11-19' })
  expect(within.failed).toBe(false)
  expect(within.snapshot.manifest.collector.settled['rest-search']).toEqual([{ from: '2026-12-01', to: '2026-12-18' }])
  expect(within.snapshot.manifest.collector.settled['rest-events']).toEqual([{ from: '2026-12-18', to: '2026-12-18' }])
  expect(within.snapshot.manifest.months.flatMap(m => m.coverage).some(c => c.reasons.includes('events-missed-window'))).toBe(false)

  const storeExpired = syncStore(tempRoot())
  storeExpired.update({
    recentFrom: '2026-12-18',
    settled: {
      'rest-events': [{ from: '2026-12-18', to: '2026-12-18' }],
      'rest-search': [{ from: '2026-11-20', to: '2026-12-18' }],
    },
  })
  const expired = await synchronize(storeExpired, syncRouteClient().client, 'recent', {}, now, { enabled: 'true', from: '2026-11-19' })
  expect(expired.failed).toBe(false)
  expect(expired.snapshot.manifest.collector.settled['rest-events']).toEqual([
    { from: '2026-11-19', to: '2026-11-19' },
    { from: '2026-12-18', to: '2026-12-18' },
  ])
  expect(expired.snapshot.manifest.months.find(m => m.month === '2026-11')?.coverage).toContainEqual({
    source: 'rest-events', from: '2026-11-19', to: '2026-11-19',
    status: 'partial', reasons: ['events-missed-window', 'events-retention-limit'],
  })
})
