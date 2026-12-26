import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { acquireSearch, synchronize } from '../../scripts/timeline/synchronize'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { parsePeriod } from '../../src/timeline/calendar'
import { eventSchema } from '../../src/timeline/events'
import { renan, profile, repo, pr, json, searchedPullRequestClient } from '../fixtures/public-activity'

it('recovers both an authored PR opening and acceptance from separate public search windows', async () => {
  const queries: string[] = []
  const client = searchedPullRequestClient(pr, queries)
  const result = await acquireSearch(client, parsePeriod(new URLSearchParams('month=2026-11'), ''))
  expect(result.failed).toBe(false)
  expect(result.settled).toEqual([{ from: '2026-11-01', to: '2026-11-30' }])
  expect(queries).toHaveLength(4)
  expect(queries.every(query => query.includes('is:public') && query.includes('author:renanfranca'))).toBe(true)
  expect(queries.some(query => query.includes('merged:2026-11-01T03:00:00Z..2026-12-01T02:59:59Z'))).toBe(true)
  expect(result.events.map(event => [event.type, event.timestamp, event.actor.login, event.relationship]).sort()).toEqual([
    ['pr_merged', '2026-11-30T12:28:52Z', 'maintainer', 'accepted_pr'],
    ['pr_opened', '2026-11-30T12:09:08Z', 'renanfranca', 'actor'],
  ])
})

it('records an authored PR accepted by a GitHub App and settles its month', async () => {
  const client = searchedPullRequestClient({ ...pr, merged_by: { id: 41898282, login: 'example-worker[bot]' } })

  const result = await acquireSearch(client, parsePeriod(new URLSearchParams('month=2026-11'), ''))

  expect(result.failed).toBe(false)
  expect(result.settled).toEqual([{ from: '2026-11-01', to: '2026-11-30' }])
  expect(result.events.map(event => [event.type, event.timestamp, event.actor.login, event.relationship]).sort()).toEqual([
    ['pr_merged', '2026-11-30T12:28:52Z', 'example-worker[bot]', 'accepted_pr'],
    ['pr_opened', '2026-11-30T12:09:08Z', 'renanfranca', 'actor'],
  ])
})

it.each([
  ['example-worker[bot]', true],
  ['[bot]', false],
  ['a[bot]x', false],
  ['a[bot][bot]', false],
  ['a[app]', false],
])('public events with actor login %s are accepted: %s', (login, accepted) => {
  const event = {
    id: 'pr_merged:42:7', type: 'pr_merged', timestamp: '2026-11-30T12:28:52Z', localDate: '2026-11-30',
    actor: { id: 41898282, login }, author: renan, relationship: 'accepted_pr',
    repository: { id: 42, name: 'example/project' }, sourceRefs: [{ source: 'rest-search', id: 'example/project#7' }],
    url: pr.html_url, subject: 'Seed improvement', resource: { number: 7 },
  }

  const parsed = eventSchema.safeParse(event)

  expect(parsed.success).toBe(accepted)
})

it('settles public commit Search results with offset timestamps while retaining the original dates', async () => {
  const dates = ['2026-12-20T20:51:35.000-03:00', '2026-12-21T02:59:59.123456+00:00', '2026-12-21T00:00:00-03:00']
  const records = dates.map((date, index) => ({
    sha: String(index + 1).repeat(40), author: renan, repository: repo,
    html_url: 'https://github.com/example/project/commit/' + String(index + 1).repeat(40),
    commit: { author: { date }, message: 'Public commit ' + (index + 1) },
  }))
  const client = new GitHubRest({ transport: async input => {
    const url = new URL(String(input))
    if (!url.pathname.startsWith('/search/')) throw new Error('Unexpected detail request')
    const items = url.pathname === '/search/commits' ? records : []
    return json({ total_count: items.length, incomplete_results: false, items })
  } })
  const result = await acquireSearch(client, parsePeriod(new URLSearchParams('date=2026-12-20'), ''))
  expect(result.failed).toBe(false)
  expect(result.settled).toEqual([{ from: '2026-12-20', to: '2026-12-20' }])
  expect(result.events.map(event => [event.timestamp, event.localDate])).toEqual([
    ['2026-12-20T23:51:35Z', '2026-12-20'],
    ['2026-12-21T02:59:59.123456Z', '2026-12-20'],
  ])
  expect(result.captures.map(capture => capture.record)).toEqual(records.slice(0, 2))
})

it('does not claim a completed search when a paginated response omits known remaining results', async () => {
  const client = new GitHubRest({ transport: async input => {
    const url = new URL(String(input))
    if (url.pathname.startsWith('/search/')) return json({ total_count: 2, incomplete_results: false, items: [] })
    return new Response(null, { status: 404 })
  } })
  const result = await acquireSearch(client, parsePeriod(new URLSearchParams('date=2026-11-30'), ''))
  expect(result.failed).toBe(true)
  expect(result.coverage[0].status).toBe('partial')
})

it('splits saturated and incomplete search windows into feasible UTC subranges', async () => {
  const queries: string[] = []
  const client = new GitHubRest({ transport: async input => {
    const query = new URL(String(input)).searchParams.get('q') ?? ''
    queries.push(query)
    if (query.includes('created:2026-11-01T03:00:00Z..2026-12-01T02:59:59Z') && query.includes('is:pr')) return json({ total_count: 1001, incomplete_results: false, items: [] })
    if (query.includes('created:2026-11-01T03:00:00Z..2026-11-16T02:59:59Z') && query.includes('is:pr')) return json({ total_count: 0, incomplete_results: true, items: [] })
    return json({ total_count: 0, incomplete_results: false, items: [] })
  } })
  const result = await acquireSearch(client, parsePeriod(new URLSearchParams('month=2026-11'), ''))
  expect(result.failed).toBe(false)
  expect(queries.some(query => query.includes('created:2026-11-01T03:00:00Z..2026-11-09T02:59:59Z'))).toBe(true)
  expect(queries.some(query => query.includes('created:2026-11-16T03:00:00Z..2026-12-01T02:59:59Z'))).toBe(true)
})

it('does not enrich irrelevant out-of-window Search hits', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-exact-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const timestamps = ['2026-12-19T02:59:59Z', '2026-12-19T03:00:00Z', '2026-12-20T02:59:59Z', '2026-12-20T03:00:00Z']
    const hits = timestamps.map((created_at, index) => ({
      number: index + 1, user: renan, created_at, repository_url: 'https://api.github.com/repos/example/project',
    }))
    const calls: string[] = []
    const client = new GitHubRest({ sleep: async () => {}, transport: async input => {
      const url = new URL(String(input))
      calls.push(url.pathname)
      if (url.pathname === '/users/renanfranca') return json(profile)
      if (url.pathname.endsWith('/events/public')) return json([])
      if (url.pathname.startsWith('/search/')) {
        const items = url.searchParams.get('q')?.includes('is:pr') && url.searchParams.get('q')?.includes('created:') ? hits : []
        return json({ total_count: items.length, incomplete_results: false, items })
      }
      if (url.pathname === '/repos/example/project') return json(repo)
      const hit = hits[Number(url.pathname.split('/').at(-1)) - 1]
      if (hit.number === 1 || hit.number === 4) return new Response(null, { status: 503 })
      return json({ ...hit, title: 'Verified title', html_url: 'https://github.com/example/project/pull/' + hit.number })
    } })
    const result = await synchronize(store, client, 'recent', { now: Date.parse('2026-12-20T18:00:00Z') })
    expect(result.failed).toBe(false)
    expect(result.snapshot.events.map(event => event.timestamp)).toEqual([timestamps[2], timestamps[1]])
    expect(calls).not.toContain('/repos/example/project/pulls/1')
    expect(calls).not.toContain('/repos/example/project/pulls/4')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
