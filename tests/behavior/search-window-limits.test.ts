import { expect, it } from 'vitest'

import type { Acquisition } from '../../scripts/timeline/acquisition'
import { acquireSearch } from '../../scripts/timeline/synchronize'
import { json, renan } from '../fixtures/public-activity'
import {
  commitHit,
  day,
  interval,
  nextSearchPage,
  pagedJson,
  searchBody,
  syncRouteClient,
  type RecordedCall,
} from '../fixtures/sync-harness'

const instant = '2026-12-19T10:00:00Z'
const oneDay = day('2026-12-19')
const twoDays = interval('2026-12-18', '2026-12-19')
const repositoryAddress = 'https://api.github.com/repos/example/project'
const sha = 'ab'.repeat(20)
const limitation = 'search-index-and-default-branch-limits'

// Answers only the commit search, and stops saturating so that no window splits forever.
async function commitSearch(
  answer: (call: RecordedCall, url: URL) => unknown,
  period = oneDay,
): Promise<Acquisition & { calls: RecordedCall[] }> {
  const { client, calls } = syncRouteClient((url, call) => {
    if (url.pathname !== '/search/commits') return undefined
    const asked = calls.filter((item) => item.path === url.pathname).length
    if (asked > 12) return json(searchBody())
    const body = answer(call, url)
    return body instanceof Response ? body : json(body)
  })
  const result = await acquireSearch(client, period)
  return { ...result, calls: calls.filter((call) => call.path === '/search/commits') }
}

const issueSearch = async (hit: unknown, period = twoDays): Promise<Acquisition> => {
  const { client } = syncRouteClient((_, call) =>
    call.query.includes('is:issue') ? json(searchBody([hit])) : undefined,
  )
  return acquireSearch(client, period)
}

it('asks for each kind of authored action within the exact period', async () => {
  const urls: URL[] = []
  const { client } = syncRouteClient((url) => {
    urls.push(url)
    return undefined
  })

  await acquireSearch(client, oneDay)

  const range = '2026-12-19T03:00:00Z..2026-12-20T02:59:59Z'
  expect(urls.map((url) => [url.pathname, url.searchParams.get('q')])).toEqual([
    ['/search/issues', `is:public is:pr author:renanfranca created:${range}`],
    ['/search/issues', `is:public is:pr is:merged author:renanfranca merged:${range}`],
    ['/search/issues', `is:public is:issue author:renanfranca created:${range}`],
    ['/search/commits', `is:public author:renanfranca author-date:${range}`],
  ])
  expect(urls.map((url) => url.searchParams.get('per_page'))).toEqual(
    urls.map(() => '100'),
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
  const { calls } = await commitSearch(
    ({ query }) =>
      searchBody([], {
        total_count: query.includes('2026-12-18T03:00:00Z..2026-12-20') ? total : 0,
      }),
    twoDays,
  )

  expect(calls).toHaveLength(windows)
})

it('stops at the tenth page and leaves the day pending', async () => {
  const { failed, events, coverage, calls } = await commitSearch(({ page }, url) => {
    const hit = commitHit(Number(page).toString(16).padStart(40, '0'), instant)
    const body = searchBody([hit], { total_count: 10 })
    return pagedJson(body, nextSearchPage(url, Number(page) + 1))
  })

  expect(calls.map((call) => call.page).at(-1)).toBe('10')
  expect([failed, events.length]).toEqual([true, 10])
  expect(coverage[0].reasons).toContain('search-incomplete')
})

it('keeps the first text of a commit that Search returns twice', async () => {
  const again = commitHit(sha, instant, {
    commit: { author: { date: instant }, message: 'Rewritten' },
  })

  const { events } = await commitSearch(() =>
    searchBody([commitHit(sha, instant), again]),
  )

  expect(events.map((event) => event.subject)).toEqual([
    'Commit abababa',
    'Commit abababa',
  ])
})

it('names the stored record of a resolved hit by its action, repository and hash', async () => {
  const { captures } = await commitSearch(() => searchBody([commitHit(sha, instant)]))

  expect(captures.map((capture) => capture.identity)).toEqual([
    `commit:example/project:${sha}`,
  ])
})

it.each([
  [{ id: 900, repository_url: repositoryAddress }, repositoryAddress + ':900'],
  [{ repository_url: repositoryAddress }, repositoryAddress + ':8'],
  [{ repository: { full_name: 'example/project' } }, 'example/project:8'],
  [{ repository: 'example/project' }, 'unresolved:8'],
  [{ id: {}, repository_url: 7 }, 'unresolved:unresolved'],
])('names the stored record of the unresolved hit %o', async (fields, name) => {
  const hit = { number: 8, user: renan, title: 'Issue', created_at: 2026, ...fields }

  const { captures, failed } = await issueSearch(hit)

  expect(failed).toBe(true)
  expect(captures[0]).toMatchObject({
    identity: 'issue_opened:' + name,
    day: '2026-12-18',
    dateUnknown: true,
    retryable: true,
    gaps: ['unverified-resource'],
  })
})

it('keeps a hit without a readable owner out of the stored records', async () => {
  const { captures, coverage, failed } = await issueSearch({ number: 8, user: {} })

  expect([captures, failed]).toEqual([[], true])
  expect(coverage.map(({ from, to, reasons }) => [from, to, reasons])).toEqual([
    ['2026-12-18', '2026-12-19', [limitation, 'unverified-resource']],
  ])
})

it('stores but does not publish a hit whose action happened in another period', async () => {
  const detail = {
    number: 8,
    user: renan,
    title: 'Issue',
    created_at: '2026-12-01T00:00:00Z',
  }
  const { client } = syncRouteClient((url, call) => {
    if (url.pathname === '/repos/example/project/issues/8') return json(detail)
    const hit = { number: 8, user: renan, repository_url: repositoryAddress }
    return call.query.includes('is:issue') ? json(searchBody([hit])) : undefined
  })

  const { events, captures, failed } = await acquireSearch(client, oneDay)

  expect([events, failed]).toEqual([[], false])
  expect(captures[0]).toMatchObject({ dateUnknown: true, day: '2026-12-19' })
  expect(captures[0].retryable).toBeUndefined()
  expect(captures[0].events.map((event) => event.id)).toEqual(['repo:42:issue_opened:8'])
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

it.each([[undefined], ['a text']])(
  'stores a commit whose details are %s to resolve it later',
  async (commit) => {
    const repository = { full_name: 'example/project' }
    const hit = { sha, author: renan, repository, commit }

    const { captures, failed } = await commitSearch(() => searchBody([hit]))

    expect(failed).toBe(true)
    expect(captures[0]).toMatchObject({
      identity: `commit:example/project:${sha}`,
      events: [],
      retryable: true,
      dateUnknown: true,
      gaps: ['unverified-resource'],
    })
  },
)
