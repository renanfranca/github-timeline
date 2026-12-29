import { expect, it } from 'vitest'

import { acquireSearch } from '../../scripts/timeline/synchronize'
import {
  commitSearch,
  instant,
  limitation,
  oneDay,
  twoDays,
} from '../fixtures/search-window'
import {
  commitHit,
  nextSearchPage,
  pagedJson,
  searchBody,
  syncRouteClient,
} from '../fixtures/sync-harness'

async function windowsAsked(total: number): Promise<string[]> {
  const whole = '2026-12-18T03:00:00Z..2026-12-20'
  const { client, calls } = syncRouteClient({
    ['/search/commits ' + whole]: searchBody([], { total_count: total }),
  })
  await acquireSearch(client, twoDays)
  return calls.filter(({ path }) => path === '/search/commits').map(({ query }) => query)
}

it('asks for each kind of authored action within the exact period', async () => {
  const { client, calls } = syncRouteClient()

  await acquireSearch(client, oneDay)

  const range = '2026-12-19T03:00:00Z..2026-12-20T02:59:59Z'
  expect(calls.map(({ path, query }) => [path, query])).toEqual([
    ['/search/issues', `is:public is:pr author:renanfranca created:${range}`],
    ['/search/issues', `is:public is:pr is:merged author:renanfranca merged:${range}`],
    ['/search/issues', `is:public is:issue author:renanfranca created:${range}`],
    ['/search/commits', `is:public author:renanfranca author-date:${range}`],
  ])
  expect(calls.map(({ url }) => url.searchParams.get('per_page'))).toEqual(
    calls.map(() => '100'),
  )
})

it.each([
  ['more results than Search returns', { total_count: 1001 }],
  ['results that Search calls incomplete', { incomplete_results: true }],
])('does not split a single day with %s', async (_, body) => {
  const { failed, settled, coverage, calls } = await commitSearch(() =>
    searchBody([], body),
  )

  expect(calls).toHaveLength(1)
  expect([failed, settled]).toEqual([true, []])
  expect(coverage.map((item) => item.reasons)).toEqual([
    ['search-incomplete', limitation],
  ])
})

it.each([
  [1000, 1],
  [1001, 3],
])('asks for two days with %i results in %i windows', async (total, windows) => {
  expect(await windowsAsked(total)).toHaveLength(windows)
})

it('stops at the tenth page and leaves the day pending', async () => {
  const { failed, events, coverage, calls } = await commitSearch(({ page, url }) => {
    const hit = commitHit(Number(page).toString(16).padStart(40, '0'), instant)
    const body = searchBody([hit], { total_count: 10 })
    return pagedJson(body, nextSearchPage(url, Number(page) + 1))
  })

  expect(calls.map((call) => call.page).at(-1)).toBe('10')
  expect([failed, events.length]).toEqual([true, 10])
  expect(coverage[0].reasons).toContain('search-incomplete')
})

it('leaves a day pending when only its end was consulted', async () => {
  const { client } = syncRouteClient()
  const bounds = { start: '2026-12-19T04:00:00Z', end: '2026-12-20T03:00:00Z' }

  const { coverage, settled, failed } = await acquireSearch(
    client,
    oneDay,
    undefined,
    bounds,
  )

  expect(coverage).toEqual([
    {
      source: 'rest-search',
      from: '2026-12-19',
      to: '2026-12-19',
      status: 'partial',
      reasons: ['partial-day', limitation],
    },
  ])
  expect([settled, failed]).toEqual([[], false])
})
