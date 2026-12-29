import { expect, it } from 'vitest'
import { acquireSearch } from '../../scripts/timeline/synchronize'
import { reply, type RecordedCall } from '../fixtures/github-routes'
import { pr, renan } from '../fixtures/public-activity'
import {
  commitHit,
  day,
  interval,
  mergedPrHit,
  nextSearchPage,
  pagedJson,
  searchBody,
  syncRouteClient,
} from '../fixtures/sync-harness'

it.each([
  ['string total_count', { total_count: '1', incomplete_results: false, items: [] }],
  [
    'string incomplete_results',
    { total_count: 0, incomplete_results: 'false', items: [] },
  ],
])('marks Search partial and failed on malformed %s', async (_, body) => {
  const { client } = syncRouteClient({ '/search/issues': body })

  const result = await acquireSearch(client, day('2026-12-19'))

  expect(result.failed).toBe(true)
  expect(result.settled).toEqual([])
  expect(
    result.coverage.some(
      (c) => c.status === 'partial' && c.reasons.includes('search-failed'),
    ),
  ).toBe(true)
})

it('follows multi-page Search pagination and settles when all commits are collected', async () => {
  const { client } = syncRouteClient({
    '/search/commits page=1': ({ url }: RecordedCall) =>
      pagedJson(
        searchBody([commitHit('1'.repeat(40), '2026-12-19T10:00:00Z')], {
          total_count: 2,
        }),
        nextSearchPage(url, 2),
      ),
    '/search/commits page=2': searchBody(
      [commitHit('2'.repeat(40), '2026-12-19T11:00:00Z')],
      { total_count: 2 },
    ),
  })

  const result = await acquireSearch(client, day('2026-12-19'))

  expect(result.failed).toBe(false)
  expect(result.settled).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
  expect(result.events.map((e) => e.id).sort()).toEqual([
    'repo:42:commit:' + '1'.repeat(40),
    'repo:42:commit:' + '2'.repeat(40),
  ])
})

it('isolates a failing PR detail lookup to its own day inside a two-day Search window', async () => {
  const { client } = syncRouteClient({
    '/search/issues is:merged': searchBody([mergedPrHit('2026-12-18T12:00:00Z')]),
    '/repos/example/project/pulls/7': reply(503),
  })

  const result = await acquireSearch(client, interval('2026-12-18', '2026-12-19'))

  expect(result.failed).toBe(true)
  expect(result.settled).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
  expect(result.coverage.find((c) => c.from === '2026-12-18')?.status).toBe('partial')
  expect(result.coverage.find((c) => c.from === '2026-12-18')?.reasons).toContain(
    'unverified-resource',
  )
  expect(result.coverage.find((c) => c.from === '2026-12-19')?.status).toBe('consulted')
})

it('keeps Search settled with fallback subject when optional issue detail is unavailable', async () => {
  const { client } = syncRouteClient({
    '/search/issues is:issue': searchBody([
      {
        number: 8,
        user: renan,
        created_at: '2026-12-19T12:00:00Z',
        repository_url: 'https://api.github.com/repos/example/project',
      },
    ]),
    '/repos/example/project/issues/8': reply(503),
  })

  const result = await acquireSearch(client, day('2026-12-19'))

  expect(result.failed).toBe(false)
  expect(result.settled).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
  expect(result.events).toHaveLength(1)
  expect(result.events[0].subject).toBe('Issue #8')
  expect(result.coverage[0].status).toBe('partial')
  expect(result.coverage[0].reasons).toContain('optional-detail-unavailable')
  const original = result.captures.find((c) => c.kind === 'original')
  expect(original?.gaps).toEqual(['optional-detail-unavailable'])
  expect(original?.retryable).not.toBe(true)
})

it('records dateUnknown and actionRange on unresolved Search hits', async () => {
  const { client } = syncRouteClient({
    '/search/issues is:merged': searchBody([mergedPrHit('not-a-date')]),
    '/repos/example/project/pulls/7': reply(503),
  })
  const result = await acquireSearch(client, interval('2026-12-18', '2026-12-19'))
  expect(result.failed).toBe(true)
  const original = result.captures.find((c) => c.kind === 'original')
  expect(original?.dateUnknown).toBe(true)
  expect(original?.actionRange).toEqual({
    from: '2026-12-18',
    to: '2026-12-19',
  })
  expect(original?.retryable).toBe(true)
  expect(original?.gaps).toEqual(['unverified-resource'])
})

it('dates a Search hit by the day its detail gives', async () => {
  const { client } = syncRouteClient({
    '/search/issues is:merged': searchBody([mergedPrHit()]),
    '/repos/example/project/pulls/7': { ...pr, merged_at: '2026-12-19T12:28:52Z' },
  })
  const result = await acquireSearch(client, interval('2026-12-18', '2026-12-19'))
  expect(result.failed).toBe(false)
  const original = result.captures.find((c) => c.kind === 'original')
  expect(original?.dateUnknown).toBeUndefined()
  expect(original?.day).toBe('2026-12-19')
})
