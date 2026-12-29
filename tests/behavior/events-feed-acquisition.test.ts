import { temporaryRoots } from '../fixtures/temporary-roots'
import { expect, it } from 'vitest'
import { acquireEvents, synchronize } from '../../scripts/timeline/synchronize'
import { collectorStateSchema } from '../../scripts/timeline/collector-state'
import { reply } from '../fixtures/github-routes'
import {
  interval,
  pagedJson,
  syncRouteClient,
  syncStore,
  watchEvent,
} from '../fixtures/sync-harness'

const temporaryRoot = temporaryRoots('timeline-events-feed-acquisition-')

const polling = (page: string) => ({ etag: `"page-${page}"`, 'x-poll-interval': '60' })

it('follows Events pagination without conditional requests and honors polling deadlines', async () => {
  const period = interval('2026-11-25', '2026-11-30')
  const feed = 'https://api.github.com/user/6011616/events/public?per_page=100&page=2'
  const star = watchEvent('1', '2026-11-30T13:00:00Z')
  const { client, calls } = syncRouteClient(
    {
      '*/events/public page=1': reply(
        200,
        { ...polling('1'), link: `<${feed}>; rel="next"` },
        [star],
      ),
      '*/events/public page=2': reply(200, polling('2'), [{ ...star, id: '2' }]),
    },
    { now: () => Date.parse('2026-11-30T15:00:00Z') },
  )
  const first = await acquireEvents(
    client,
    period,
    undefined,
    Date.parse('2026-11-30T15:00:00Z'),
  )
  expect(first.events).toHaveLength(2)
  expect(collectorStateSchema.safeParse({ poll: first.state }).success).toBe(true)
  const second = await acquireEvents(
    client,
    period,
    first.state,
    Date.parse('2026-11-30T15:02:00Z'),
  )
  expect(second.events).toHaveLength(2)
  expect(second.failed).toBe(false)
  const asked = calls.filter(({ path }) => path.endsWith('/events/public'))
  expect(asked.map(({ page, etag }) => [page, etag])).toEqual([
    ['1', null],
    ['2', null],
    ['1', null],
    ['2', null],
  ])
})

it('recovers older and newer pending Events dates in one feed poll without processing the settled day between them', async () => {
  const store = syncStore(temporaryRoot())
  store.update({
    recentFrom: '2026-12-19',
    settled: {
      'rest-events': [{ from: '2026-12-20', to: '2026-12-20' }],
      'rest-search': [{ from: '2026-12-19', to: '2026-12-21' }],
    },
  })
  const settledRepository = { repo: { id: 43, name: 'example/settled' } }
  const { client, calls } = syncRouteClient({
    '*/events/public': [
      watchEvent('21', '2026-12-21T12:00:00Z'),
      watchEvent('20', '2026-12-20T12:00:00Z', settledRepository),
      watchEvent('19', '2026-12-19T12:00:00Z'),
    ],
  })

  const result = await synchronize(store, client, 'recent', {
    now: Date.parse('2026-12-22T12:00:00Z'),
  })
  expect(result.failed).toBe(false)
  expect(result.snapshot.events.map((event) => event.localDate)).toEqual([
    '2026-12-21',
    '2026-12-19',
  ])
  expect(result.snapshot.manifest.collector.settled['rest-events']).toEqual([
    { from: '2026-12-19', to: '2026-12-21' },
  ])
  const paths = calls.map(({ path }) => path)
  expect(paths.filter((path) => path.endsWith('/events/public'))).toHaveLength(1)
  expect(paths).not.toContain('/repos/example/settled')
  expect(paths.filter((path) => path.startsWith('/search/'))).toEqual([])
})

const hundredStars = (page: number, oldest = '2026-12-19T12:00:00Z') => [
  ...Array.from({ length: 99 }, (_, index) =>
    watchEvent(String(page * 100 + index), '2026-12-19T12:00:00Z'),
  ),
  watchEvent(String(page * 100 + 99), oldest),
]

// Reads the last day of a full feed, whose third and last page ends with the given time.
async function fullFeed(oldest: string) {
  const next = 'https://api.github.com/users/renanfranca/events/public?per_page=100&page='
  const now = Date.parse('2026-12-20T12:00:00Z')
  const { client, calls } = syncRouteClient(
    {
      '*/events/public page=1': pagedJson(hundredStars(1), next + '2'),
      '*/events/public page=2': pagedJson(hundredStars(2), next + '3'),
      '*/events/public page=3': hundredStars(3, oldest),
    },
    { now: () => now },
  )
  const result = await acquireEvents(
    client,
    interval('2026-12-18', '2026-12-19'),
    undefined,
    now,
  )
  const pages = calls
    .filter(({ path }) => path.endsWith('/events/public'))
    .map(({ page }) => page)
  return { ...result, pages }
}

it('settles an Events capacity limitation only on the dates whose available feed does not reach their beginning', async () => {
  const { failed, settled, coverage, pages } = await fullFeed('2026-12-18T12:00:00Z')

  expect(failed).toBe(false)
  expect(settled).toEqual([{ from: '2026-12-18', to: '2026-12-19' }])
  expect(coverage.map((record) => [record.from, record.to, record.status])).toEqual([
    ['2026-12-18', '2026-12-18', 'partial'],
    ['2026-12-19', '2026-12-19', 'consulted'],
  ])
  expect(pages).toEqual(['1', '2', '3'])
})

it('consults every day of a full Events feed that reaches beyond them', async () => {
  const { coverage } = await fullFeed('2026-12-17T23:59:00Z')

  expect(coverage.map((record) => [record.from, record.to, record.status])).toEqual([
    ['2026-12-18', '2026-12-19', 'consulted'],
  ])
})

it('retains a failed Events page polling deadline and leaves unfinished days pending', async () => {
  const period = interval('2026-12-18', '2026-12-19')
  const now = Date.parse('2026-12-20T12:00:00Z')
  const { client, calls } = syncRouteClient(
    { '*': reply(503, { 'x-poll-interval': '120' }) },
    { now: () => now },
  )
  const first = await acquireEvents(client, period, undefined, now)
  expect(first.failed).toBe(true)
  expect(first.settled).toEqual([])
  expect(first.state).toEqual({ nextPollAt: now + 120000 })
  const before = calls.length
  const deferred = await acquireEvents(client, period, first.state, now + 60000)
  expect(deferred.failed).toBe(true)
  expect(deferred.settled).toEqual([])
  expect(calls).toHaveLength(before)
})
