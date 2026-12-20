import { expect, it } from 'vitest'
import { acquireSearch, acquireEvents } from '../../scripts/timeline/synchronize'
import { collectorStateSchema } from '../../scripts/timeline/collector-state'
import { normalizeEvent } from '../../scripts/timeline/normalize'
import { reconcile } from '../../src/timeline/reconcile'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { parsePeriod } from '../../src/timeline/calendar'

const renan = { id: 6011616, login: 'renanfranca' }
const maintainer = { id: 99, login: 'maintainer' }
const repo = { id: 42, full_name: 'example/project', private: false, visibility: 'public', html_url: 'https://github.com/example/project' }
const pr = {
  number: 7, user: renan, title: 'Seed improvement', created_at: '2026-11-30T12:09:08Z',
  merged_at: '2026-11-30T12:28:52Z', merged_by: maintainer,
  html_url: 'https://github.com/example/project/pull/7',
}
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })

it('recovers both an authored PR opening and acceptance from separate public search windows', async () => {
  const queries: string[] = []
  const client = new GitHubRest({ transport: async input => {
    const url = new URL(String(input))
    if (url.pathname === '/search/issues' || url.pathname === '/search/commits') {
      const query = url.searchParams.get('q') ?? ''
      queries.push(query)
      const items = query.includes('is:pr') ? [{ number: 7, repository_url: 'https://api.github.com/repos/example/project' }] : []
      return json({ total_count: items.length, incomplete_results: false, items })
    }
    if (url.pathname === '/repos/example/project/pulls/7') return json(pr)
    if (url.pathname === '/repos/example/project') return json(repo)
    return new Response(null, { status: 404 })
  } })
  const result = await acquireSearch(client, parsePeriod(new URLSearchParams('month=2026-11'), ''))
  expect(result.failed).toBe(false)
  expect(queries).toHaveLength(4)
  expect(queries.every(query => query.includes('is:public') && query.includes('author:renanfranca'))).toBe(true)
  expect(queries.some(query => query.includes('merged:2026-11-01..2026-12-01'))).toBe(true)
  expect(result.events.map(event => [event.type, event.timestamp, event.actor.login, event.relationship]).sort()).toEqual([
    ['pr_merged', '2026-11-30T12:28:52Z', 'maintainer', 'accepted_pr'],
    ['pr_opened', '2026-11-30T12:09:08Z', 'renanfranca', 'actor'],
  ])
})

it('preserves independent pushes and verified authored commits without guessing content from a head SHA', async () => {
  const sha = 'a'.repeat(40)
  const client = new GitHubRest({ transport: async input => {
    const path = new URL(String(input)).pathname
    if (path === '/repos/example/project') return json(repo)
    if (path === '/repos/example/project/commits/' + sha) return json({
      sha, author: renan, html_url: 'https://github.com/example/project/commit/' + sha,
      commit: { author: { date: '2026-11-29T12:00:00Z', email: 'excluded@example.test' }, message: 'Actual subject\n\nPrivate body' },
    })
    return new Response(null, { status: 404 })
  } })
  const push = { id: '100', type: 'PushEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-11-30T13:00:00Z', payload: { ref: 'refs/heads/main', head: sha } }
  const first = await normalizeEvent(client, push, 'rest-events')
  expect(first.events.map(event => event.type)).toEqual(['push'])
  expect(first.events[0].subject).toBe('refs/heads/main')
  const second = await normalizeEvent(client, { ...push, id: '101', payload: { ...push.payload, commits: [{ sha }] } }, 'gharchive')
  const third = await normalizeEvent(client, { ...push, id: '102', payload: { ...push.payload, commits: [{ sha }] } }, 'gharchive')
  const rows = reconcile(first.events, [...second.events, ...third.events]).events
  expect(rows.filter(event => event.type === 'push')).toHaveLength(3)
  expect(rows.filter(event => event.type === 'commit').map(event => event.subject)).toEqual(['Actual subject'])
  expect(JSON.stringify(rows)).not.toContain('excluded@example.test')
  expect(JSON.stringify(rows)).not.toContain('Private body')
})

it('uses authoritative merge data, preserves repeated closes/reopens, and never infers merging from an update', async () => {
  const client = new GitHubRest({ transport: async input => {
    const path = new URL(String(input)).pathname
    if (path === '/repos/example/project') return json(repo)
    if (path === '/repos/example/project/pulls/7') return json({ ...pr, merged_by: renan })
    return new Response(null, { status: 404 })
  } })
  const event = { id: '100', type: 'PullRequestEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-11-30T12:28:53Z', payload: { action: 'closed', number: 7, pull_request: { merged: true } } }
  const merge = await normalizeEvent(client, event, 'rest-events')
  expect(merge.events.map(row => [row.type, row.timestamp, row.relationship])).toEqual([['pr_merged', '2026-11-30T12:28:52Z', 'actor']])
  const close = await normalizeEvent(client, { ...event, id: '99', created_at: '2026-11-30T12:15:00Z', payload: { ...event.payload, pull_request: { merged: false } } }, 'gharchive')
  const reopen = await normalizeEvent(client, { ...event, id: '98', created_at: '2026-11-30T12:20:00Z', payload: { ...event.payload, action: 'reopened' } }, 'gharchive')
  expect(reconcile([], [...merge.events, ...close.events, ...reopen.events]).events.map(row => row.type)).toEqual(['pr_merged', 'pr_reopened', 'pr_closed'])
})

it('normalizes other public actor actions using resource IDs and factual links', async () => {
  const fork = { id: 43, full_name: 'example/fork', private: false, visibility: 'public', html_url: 'https://github.com/example/fork' }
  const client = new GitHubRest({ transport: async input => {
    const path = new URL(String(input)).pathname
    const routes: Record<string, unknown> = {
      '/repos/example/project': repo,
      '/repos/example/fork': fork,
      '/repos/example/project/issues/8': { number: 8, user: renan, title: 'Issue title', created_at: '2026-11-30T13:00:00Z', html_url: 'https://github.com/example/project/issues/8' },
      '/repos/example/project/pulls/7': pr,
      '/repos/example/project/pulls/7/reviews/22': { id: 22, user: renan, state: 'APPROVED', submitted_at: '2026-11-30T13:00:00Z', html_url: pr.html_url + '#pullrequestreview-22' },
      '/repos/example/project/pulls/comments/23': { id: 23, user: renan, created_at: '2026-11-30T13:00:00Z', html_url: pr.html_url + '#discussion_r23', body: 'excluded body' },
      '/repos/example/project/issues/comments/24': { id: 24, user: renan, created_at: '2026-11-30T13:00:00Z', html_url: 'https://github.com/example/project/issues/8#issuecomment-24', body: 'excluded body' },
      '/repos/example/project/releases/25': { id: 25, tag_name: 'v1', name: 'Version 1', html_url: 'https://github.com/example/project/releases/tag/v1' },
      '/repos/example/project/git/ref/heads/main': { ref: 'refs/heads/main' },
    }
    return path in routes ? json(routes[path]) : new Response(null, { status: 404 })
  } })
  const cases = [
    ['IssuesEvent', { action: 'opened', issue: { number: 8 } }, 'issue_opened'],
    ['IssuesEvent', { action: 'closed', issue: { number: 8 } }, 'issue_closed'],
    ['IssuesEvent', { action: 'reopened', issue: { number: 8 } }, 'issue_reopened'],
    ['PullRequestReviewEvent', { action: 'submitted', pull_request: { number: 7 }, review: { id: 22 } }, 'review'],
    ['PullRequestReviewCommentEvent', { action: 'created', pull_request: { number: 7 }, comment: { id: 23 } }, 'review_comment'],
    ['IssueCommentEvent', { action: 'created', issue: { number: 8 }, comment: { id: 24 } }, 'issue_comment'],
    ['ReleaseEvent', { action: 'published', release: { id: 25 } }, 'release'],
    ['CreateEvent', { ref_type: 'branch', ref: 'main' }, 'ref_created'],
    ['DeleteEvent', { ref_type: 'tag', ref: 'old' }, 'ref_deleted'],
    ['ForkEvent', { forkee: fork }, 'fork'],
    ['WatchEvent', { action: 'started' }, 'star'],
  ] as const
  for (const [index, [type, payload, expected]] of cases.entries()) {
    const result = await normalizeEvent(client, { id: String(index + 200), type, actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-11-30T13:00:00Z', payload }, 'rest-events')
    expect(result.events.map(event => event.type)).toEqual([expected])
    expect(result.events[0].url).toMatch(/^https:\/\/github\.com\/example\//)
    expect(JSON.stringify(result.events)).not.toContain('excluded body')
  }
})

it('follows Events pagination and reuses safe conditional state without inventing activity on 304', async () => {
  const period = parsePeriod(new URLSearchParams('from=2026-11-25&to=2026-11-30'), '')
  const calls: { page: string; etag: string | null }[] = []
  const event = { type: 'WatchEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-11-30T13:00:00Z', payload: { action: 'started' } }
  const client = new GitHubRest({ transport: async (input, options) => {
    const url = new URL(String(input))
    if (url.pathname === '/repos/example/project') return json(repo)
    const page = url.searchParams.get('page') ?? '1'
    const etag = new Headers(options?.headers).get('if-none-match')
    calls.push({ page, etag })
    const headers = new Headers({ etag: '"page-' + page + '"', 'x-poll-interval': '60' })
    if (page === '1') headers.set('link', '<https://api.github.com/user/6011616/events/public?per_page=100&page=2>; rel="next"')
    return etag ? new Response(null, { status: 304, headers }) : new Response(JSON.stringify([{ ...event, id: page }]), { headers })
  } })
  const first = await acquireEvents(client, period, undefined, Date.parse('2026-11-30T15:00:00Z'))
  expect(first.events).toHaveLength(2)
  expect(collectorStateSchema.safeParse({ poll: first.state }).success).toBe(true)
  const second = await acquireEvents(client, period, first.state, Date.parse('2026-11-30T15:02:00Z'))
  expect(second.events).toEqual([])
  expect(second.failed).toBe(false)
  expect(calls).toEqual([{ page: '1', etag: null }, { page: '2', etag: null }, { page: '1', etag: '"page-1"' }, { page: '2', etag: '"page-2"' }])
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
    if (query.includes('created:2026-11-01..2026-12-01') && query.includes('is:pr')) return json({ total_count: 1001, incomplete_results: false, items: [] })
    if (query.includes('created:2026-11-01..2026-11-16') && query.includes('is:pr')) return json({ total_count: 0, incomplete_results: true, items: [] })
    return json({ total_count: 0, incomplete_results: false, items: [] })
  } })
  const result = await acquireSearch(client, parsePeriod(new URLSearchParams('month=2026-11'), ''))
  expect(result.failed).toBe(false)
  expect(queries.some(query => query.includes('created:2026-11-01..2026-11-08'))).toBe(true)
  expect(queries.some(query => query.includes('created:2026-11-17..2026-12-01'))).toBe(true)
})

it('respects a long GitHub Retry-After without additional HTTP calls', async () => {
  let calls = 0
  const client = new GitHubRest({ now: () => 1000, transport: async () => {
    calls++
    return new Response(null, { status: 429, headers: { 'retry-after': '120' } })
  } })
  await expect(client.request('/search/issues')).rejects.toThrow('HTTP 429')
  await expect(client.request('/search/commits')).rejects.toThrow('HTTP 429')
  expect(calls).toBe(1)
})
