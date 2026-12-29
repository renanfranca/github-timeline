import { expect, it } from 'vitest'
import { synchronize } from '../../scripts/timeline/synchronize'
import { temporaryRoots } from '../fixtures/temporary-roots'
import {
  day,
  interval,
  syncRouteClient,
  syncStore,
  watchEvent,
} from '../fixtures/sync-harness'

const tempRoot = temporaryRoots('timeline-manual-sync-')

it.each([
  ['before start', '2026-12-20T02:59:59Z'],
  ['at exact start boundary', '2026-12-20T03:00:00Z'],
])(
  'rejects manual synchronization %s without making HTTP requests',
  async (_, nowIso) => {
    const store = syncStore(tempRoot())
    const { client, calls } = syncRouteClient()

    await expect(
      synchronize(store, client, day('2026-12-20'), { now: Date.parse(nowIso) }),
    ).rejects.toThrow('Acquisition interval is in the future')
    expect(calls).toEqual([])
  },
)

it('clamps ongoing manual days to now, leaves recentThrough unchanged, and disables manual archiving', async () => {
  const store = syncStore(tempRoot())
  store.update({ recentFrom: '2026-12-19' })
  const { client, calls } = syncRouteClient({
    '*/events/public': [
      watchEvent('1', '2026-12-20T14:00:00Z'),
      watchEvent('2', '2026-12-20T15:00:00Z'),
    ],
  })

  const result = await synchronize(store, client, interval('2026-12-19', '2026-12-20'), {
    now: Date.parse('2026-12-20T15:00:00Z'),
    config: { enabled: 'true', from: '2026-01-01' },
  })

  expect(result.failed).toBe(false)
  expect(result.archiveManual).toBe(false)
  expect(result.snapshot.events.map((e) => e.timestamp)).toEqual(['2026-12-20T14:00:00Z'])
  const searchQueries = calls
    .filter((c) => c.path.startsWith('/search/'))
    .map((c) => c.query)
  expect(searchQueries).toHaveLength(4)
  expect(searchQueries.every((q) => q.includes('..2026-12-20T14:59:59Z'))).toBe(true)
  expect(result.snapshot.manifest.collector.settled).toEqual({
    'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }],
    'rest-search': [{ from: '2026-12-19', to: '2026-12-19' }],
  })
  const december = result.snapshot.manifest.months.find((m) => m.month === '2026-12')
  const limitationsOf = (source: string, from: string) =>
    december?.coverage.find((c) => c.source === source && c.from === from)
  expect(limitationsOf('rest-events', '2026-12-19')?.status).toBe('consulted')
  expect(limitationsOf('rest-search', '2026-12-19')?.status).toBe('consulted')
  const unfinished = {
    status: 'partial',
    reasons: expect.arrayContaining(['partial-day']),
  }
  expect(limitationsOf('rest-events', '2026-12-20')).toMatchObject(unfinished)
  expect(limitationsOf('rest-search', '2026-12-20')).toMatchObject(unfinished)
  expect(result.snapshot.manifest.recentThrough).toBeNull()
})
