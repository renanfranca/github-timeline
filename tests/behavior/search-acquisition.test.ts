import { expect, it } from 'vitest'

import { acquireSearch, synchronize } from '../../scripts/timeline/synchronize'
import { reply } from '../fixtures/github-routes'
import { renan } from '../fixtures/public-activity'
import {
  commitHit,
  day,
  interval,
  searchBody,
  searchQueries,
  syncRouteClient,
  syncStore,
} from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-search-acquisition-')

it('settles public commit Search results with offset timestamps while retaining the original dates', async () => {
  const dates = [
    '2026-12-20T20:51:35.000-03:00',
    '2026-12-21T02:59:59.123456+00:00',
    '2026-12-21T00:00:00-03:00',
  ]
  const records = dates.map((date, index) =>
    commitHit(String(index + 1).repeat(40), date),
  )
  const { client, calls } = syncRouteClient({ '/search/commits': searchBody(records) })
  const result = await acquireSearch(client, day('2026-12-20'))
  expect(result.failed).toBe(false)
  expect(result.settled).toEqual([{ from: '2026-12-20', to: '2026-12-20' }])
  expect(result.events.map((event) => [event.timestamp, event.localDate])).toEqual([
    ['2026-12-20T23:51:35Z', '2026-12-20'],
    ['2026-12-21T02:59:59.123456Z', '2026-12-20'],
  ])
  expect(result.captures.map((capture) => capture.record)).toEqual(records.slice(0, 2))
  expect(calls.filter(({ path }) => !path.startsWith('/search/'))).toEqual([])
})

it('does not claim a completed search when a paginated response omits known remaining results', async () => {
  const { client } = syncRouteClient({ '/search/*': searchBody([], { total_count: 2 }) })
  const result = await acquireSearch(client, day('2026-11-30'))
  expect(result.failed).toBe(true)
  expect(result.coverage[0].status).toBe('partial')
})

it('splits saturated and incomplete search windows into feasible UTC subranges', async () => {
  const month = 'created:2026-11-01T03:00:00Z..2026-12-01T02:59:59Z'
  const half = 'created:2026-11-01T03:00:00Z..2026-11-16T02:59:59Z'
  const { client, calls } = syncRouteClient({
    ['/search/issues is:pr ' + month]: searchBody([], { total_count: 1001 }),
    ['/search/issues is:pr ' + half]: searchBody([], { incomplete_results: true }),
  })
  const result = await acquireSearch(client, interval('2026-11-01', '2026-11-30'))
  const queries = searchQueries(calls)
  expect(result.failed).toBe(false)
  expect(
    queries.some((query) =>
      query.includes('created:2026-11-01T03:00:00Z..2026-11-09T02:59:59Z'),
    ),
  ).toBe(true)
  expect(
    queries.some((query) =>
      query.includes('created:2026-11-16T03:00:00Z..2026-12-01T02:59:59Z'),
    ),
  ).toBe(true)
})

it('does not enrich irrelevant out-of-window Search hits', async () => {
  const store = syncStore(temporaryRoot())
  const timestamps = [
    '2026-12-19T02:59:59Z',
    '2026-12-19T03:00:00Z',
    '2026-12-20T02:59:59Z',
    '2026-12-20T03:00:00Z',
  ]
  const hits = timestamps.map((created_at, index) => ({
    number: index + 1,
    user: renan,
    created_at,
    repository_url: 'https://api.github.com/repos/example/project',
  }))
  const detail = (number: number) => ({
    ...hits[number - 1],
    title: 'Verified title',
    html_url: 'https://github.com/example/project/pull/' + number,
  })
  const { client, calls } = syncRouteClient({
    '/search/issues is:pr created:': searchBody(hits),
    '*/pulls/1': reply(503),
    '*/pulls/2': detail(2),
    '*/pulls/3': detail(3),
    '*/pulls/4': reply(503),
  })
  const result = await synchronize(store, client, 'recent', {
    now: Date.parse('2026-12-20T18:00:00Z'),
  })
  expect(result.failed).toBe(false)
  expect(result.snapshot.events.map((event) => event.timestamp)).toEqual([
    timestamps[2],
    timestamps[1],
  ])
  const paths = calls.map(({ path }) => path)
  expect(paths).not.toContain('/repos/example/project/pulls/1')
  expect(paths).not.toContain('/repos/example/project/pulls/4')
})
