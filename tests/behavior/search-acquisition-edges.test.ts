import { expect, it } from 'vitest'
import { acquireSearch } from '../../scripts/timeline/synchronize'
import { json, pr, renan } from '../fixtures/public-activity'
import { commitHit, day, interval, mergedPrHit, nextSearchPage, pagedJson, searchBody, syncRouteClient } from '../fixtures/sync-harness'

it.each([
  ['string total_count', { total_count: '1', incomplete_results: false, items: [] }],
  ['string incomplete_results', { total_count: 0, incomplete_results: 'false', items: [] }],
])('marks Search partial and failed on malformed %s', async (_, body) => {
  const { client } = syncRouteClient(url => {
    if (url.pathname === '/search/issues') return json(body)
  })

  const result = await acquireSearch(client, day('2026-12-19'))

  expect(result.failed).toBe(true)
  expect(result.settled).toEqual([])
  expect(result.coverage.some(c => c.status === 'partial' && c.reasons.includes('search-failed'))).toBe(true)
})

it('follows multi-page Search pagination and settles when all commits are collected', async () => {
  const { client } = syncRouteClient((url, call) => {
    if (url.pathname !== '/search/commits') return undefined
    if (call.page === '1') {
      return pagedJson(searchBody([commitHit('1'.repeat(40), '2026-12-19T10:00:00Z')], { total_count: 2 }), nextSearchPage(url, 2))
    }
    return json(searchBody([commitHit('2'.repeat(40), '2026-12-19T11:00:00Z')], { total_count: 2 }))
  })

  const result = await acquireSearch(client, day('2026-12-19'))

  expect(result.failed).toBe(false)
  expect(result.settled).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
  expect(result.events.map(e => e.id).sort()).toEqual([
    'repo:42:commit:' + '1'.repeat(40),
    'repo:42:commit:' + '2'.repeat(40),
  ])
})

it('marks single-day Search incomplete on saturation, incomplete_results, and 10-page cap', async () => {
  const saturated = syncRouteClient(url => {
    if (url.pathname === '/search/commits') return json({ total_count: 1001, incomplete_results: false, items: [] })
  })
  const rSat = await acquireSearch(saturated.client, day('2026-12-19'))
  expect(rSat.failed).toBe(true)
  expect(rSat.settled).toEqual([])
  expect(rSat.coverage.some(c => c.reasons.includes('search-incomplete'))).toBe(true)
  expect(saturated.calls.filter(c => c.path === '/search/commits')).toHaveLength(1)

  const incomplete = syncRouteClient(url => {
    if (url.pathname === '/search/commits') return json({ total_count: 0, incomplete_results: true, items: [] })
  })
  const rInc = await acquireSearch(incomplete.client, day('2026-12-19'))
  expect(rInc.failed).toBe(true)
  expect(rInc.settled).toEqual([])
  expect(rInc.coverage.some(c => c.reasons.includes('search-incomplete'))).toBe(true)

  const capped = syncRouteClient((url, call) => {
    if (url.pathname !== '/search/commits') return undefined
    const page = Number(call.page)
    const sha = page.toString(16).padStart(40, '0')
    return pagedJson(searchBody([commitHit(sha, '2026-12-19T10:00:00Z')], { total_count: 10 }), nextSearchPage(url, page + 1))
  })
  const rCap = await acquireSearch(capped.client, day('2026-12-19'))
  expect(rCap.failed).toBe(true)
  expect(rCap.settled).toEqual([])
  expect(rCap.coverage.some(c => c.reasons.includes('search-incomplete'))).toBe(true)
  const commitCalls = capped.calls.filter(c => c.path === '/search/commits')
  expect(commitCalls).toHaveLength(10)
  expect(commitCalls.some(c => c.page === '11')).toBe(false)
})

it('isolates a failing PR detail lookup to its own day inside a two-day Search window', async () => {
  const { client } = syncRouteClient((url, call) => {
    if (url.pathname === '/search/issues' && call.query.includes('is:merged')) {
      return json(searchBody([mergedPrHit('2026-12-18T12:00:00Z')]))
    }
    if (url.pathname === '/repos/example/project/pulls/7') return new Response(null, { status: 503 })
  })

  const result = await acquireSearch(client, interval('2026-12-18', '2026-12-19'))

  expect(result.failed).toBe(true)
  expect(result.settled).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
  expect(result.coverage.find(c => c.from === '2026-12-18')?.status).toBe('partial')
  expect(result.coverage.find(c => c.from === '2026-12-18')?.reasons).toContain('unverified-resource')
  expect(result.coverage.find(c => c.from === '2026-12-19')?.status).toBe('consulted')
})

it('keeps Search settled with fallback subject when optional issue detail is unavailable', async () => {
  const { client } = syncRouteClient((url, call) => {
    if (url.pathname === '/search/issues' && call.query.includes('is:issue')) {
      return json(searchBody([{
        number: 8, user: renan, created_at: '2026-12-19T12:00:00Z',
        repository_url: 'https://api.github.com/repos/example/project',
      }]))
    }
    if (url.pathname === '/repos/example/project/issues/8') return new Response(null, { status: 503 })
  })

  const result = await acquireSearch(client, day('2026-12-19'))

  expect(result.failed).toBe(false)
  expect(result.settled).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
  expect(result.events).toHaveLength(1)
  expect(result.events[0].subject).toBe('Issue #8')
  expect(result.coverage[0].status).toBe('partial')
  expect(result.coverage[0].reasons).toContain('optional-detail-unavailable')
  const original = result.captures.find(c => c.kind === 'original')
  expect(original?.gaps).toEqual(['optional-detail-unavailable'])
  expect(original?.retryable).not.toBe(true)
})

it('records dateUnknown and actionRange on unresolved Search hits and clears them once detail provides merged_at', async () => {
  const unresolved = syncRouteClient((url, call) => {
    if (url.pathname === '/search/issues' && call.query.includes('is:merged')) {
      return json(searchBody([{
        number: 7, user: renan, repository_url: 'https://api.github.com/repos/example/project',
        pull_request: { merged_at: 'not-a-date' },
      }]))
    }
    if (url.pathname === '/repos/example/project/pulls/7') return new Response(null, { status: 503 })
  })
  const rUnresolved = await acquireSearch(unresolved.client, interval('2026-12-18', '2026-12-19'))
  expect(rUnresolved.failed).toBe(true)
  const capA = rUnresolved.captures.find(c => c.kind === 'original')
  expect(capA?.dateUnknown).toBe(true)
  expect(capA?.actionRange).toEqual({ kind: 'interval', from: '2026-12-18', to: '2026-12-19' })
  expect(capA?.retryable).toBe(true)
  expect(capA?.gaps).toEqual(['unverified-resource'])

  const resolved = syncRouteClient((url, call) => {
    if (url.pathname === '/search/issues' && call.query.includes('is:merged')) {
      return json(searchBody([{
        number: 7, user: renan, repository_url: 'https://api.github.com/repos/example/project',
        pull_request: {},
      }]))
    }
    if (url.pathname === '/repos/example/project/pulls/7') {
      return json({ ...pr, merged_at: '2026-12-19T12:28:52Z' })
    }
  })
  const rResolved = await acquireSearch(resolved.client, interval('2026-12-18', '2026-12-19'))
  expect(rResolved.failed).toBe(false)
  const capB = rResolved.captures.find(c => c.kind === 'original')
  expect(capB?.dateUnknown).toBeUndefined()
  expect(capB?.day).toBe('2026-12-19')
})
