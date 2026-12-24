import { expect, it } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { KnownEvents } from '../../scripts/timeline/known-events'
import { acquireSearch, acquireEvents, synchronize } from '../../scripts/timeline/synchronize'
import { collectorStateSchema } from '../../scripts/timeline/collector-state'
import { normalizeEvent } from '../../scripts/timeline/normalize'
import { reconcile } from '../../src/timeline/reconcile'
import { GitHubError, GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { parsePeriod } from '../../src/timeline/calendar'
import { eventSchema } from '../../src/timeline/events'

const renan = { id: 6011616, login: 'renanfranca' }
const maintainer = { id: 99, login: 'maintainer' }
const repo = { id: 42, full_name: 'example/project', private: false, visibility: 'public', html_url: 'https://github.com/example/project' }
const pr = {
  number: 7, user: renan, title: 'Seed improvement', created_at: '2026-11-30T12:09:08Z',
  merged_at: '2026-11-30T12:28:52Z', merged_by: maintainer,
  html_url: 'https://github.com/example/project/pull/7',
}
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })

const searchedPullRequestClient = (detail: typeof pr, queries: string[] = []) => new GitHubRest({ transport: async input => {
  const url = new URL(String(input))
  if (url.pathname === '/search/issues' || url.pathname === '/search/commits') {
    const query = url.searchParams.get('q') ?? ''
    queries.push(query)
    const items = query.includes('is:pr') ? [{ number: 7, repository_url: 'https://api.github.com/repos/example/project' }] : []
    return json({ total_count: items.length, incomplete_results: false, items })
  }
  if (url.pathname === '/repos/example/project/pulls/7') return json(detail)
  if (url.pathname === '/repos/example/project') return json(repo)
  return new Response(null, { status: 404 })
} })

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

it('follows Events pagination without conditional requests and honors polling deadlines', async () => {
  const period = parsePeriod(new URLSearchParams('from=2026-11-25&to=2026-11-30'), '')
  const calls: { page: string; etag: string | null }[] = []
  const event = { type: 'WatchEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-11-30T13:00:00Z', payload: { action: 'started' } }
  const client = new GitHubRest({ now: () => Date.parse('2026-11-30T15:00:00Z'), transport: async (input, options) => {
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
  expect(second.events).toHaveLength(2)
  expect(second.failed).toBe(false)
  expect(calls).toEqual([{ page: '1', etag: null }, { page: '2', etag: null }, { page: '1', etag: null }, { page: '2', etag: null }])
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

it('retains a known push and known child commit while verifying an archived new child with an empty message', async () => {
  const sha = 'a'.repeat(40)
  const nextSha = 'b'.repeat(40)
  const source = { id: '100', type: 'PushEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-11-30T13:00:00Z', payload: { ref: 'refs/heads/main', head: sha, commits: [{ sha }] } }
  const requests: string[] = []
  const transport: typeof fetch = async input => {
    const path = new URL(String(input)).pathname
    requests.push(path)
    if (path === '/repos/example/project') return json(repo)
    const hash = path.split('/').at(-1)
    if (hash === sha || hash === nextSha) return json({
      sha: hash, author: renan, html_url: 'https://github.com/example/project/commit/' + hash,
      commit: { author: { date: '2026-11-29T12:00:00Z' }, message: hash === sha ? 'Known subject' : '' },
    })
    return new Response(null, { status: 404 })
  }
  const original = await normalizeEvent(new GitHubRest({ transport }), source, 'rest-events')
  requests.length = 0
  const result = await normalizeEvent(new GitHubRest({ transport }), {
    ...source, payload: { ...source.payload, commits: [{ sha }, { sha: nextSha }] },
  }, 'gharchive', new KnownEvents(original.events))
  expect(requests).toEqual(['/repos/example/project/commits/' + nextSha])
  expect(result.events.map(event => [event.type, event.subject])).toEqual([
    ['push', 'refs/heads/main'], ['commit', 'Known subject'], ['commit', 'Commit ' + nextSha],
  ])
  expect(result.events[0].sourceRefs).toEqual([{ source: 'gharchive', id: '100' }, { source: 'rest-events', id: '100' }])
})

it('settles successful empty days independently and retries only pending daily work after cache loss', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-daily-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const calls: string[] = []
    let failSearch = true
    const client = () => new GitHubRest({ sleep: async () => {}, transport: async input => {
      const url = new URL(String(input))
      calls.push(url.searchParams.get('q') ?? url.pathname)
      if (url.pathname === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (url.pathname.endsWith('/events/public')) return json([])
      if (failSearch && url.pathname === '/search/commits') return new Response(null, { status: 503 })
      return json({ total_count: 0, incomplete_results: false, items: [] })
    } })
    const initial = await synchronize(store, client(), 'recent', {}, Date.parse('2026-12-20T12:00:00Z'))
    expect(initial.failed).toBe(true)
    expect(initial.snapshot.manifest.collector).toMatchObject({
      recentFrom: '2026-12-19', settled: { 'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }] },
    })
    expect(initial.snapshot.manifest.collector.settled['rest-search']).toBeUndefined()
    failSearch = false
    calls.length = 0
    const recovered = await synchronize(new SnapshotStore(root), client(), 'recent', {}, Date.parse('2026-12-20T18:00:00Z'))
    expect(recovered.failed).toBe(false)
    expect(calls.some(call => call.includes('created:2026-12-19T03:00:00Z..2026-12-20T02:59:59Z'))).toBe(true)
    expect(calls.some(call => call.endsWith('/events/public'))).toBe(false)
    expect(recovered.snapshot.manifest.recentThrough).toBe('2026-12-19')
    calls.length = 0
    await synchronize(new SnapshotStore(root), client(), 'recent', {}, Date.parse('2026-12-20T19:00:00Z'))
    expect(calls).toEqual([])
    const next = await synchronize(store, client(), 'recent', {}, Date.parse('2026-12-21T12:00:00Z'))
    expect(next.snapshot.manifest.collector.settled['rest-search']).toEqual([{ from: '2026-12-19', to: '2026-12-20' }])
    expect(calls.filter(call => call.includes('created:')).every(call => call.includes('2026-12-20T03:00:00Z..2026-12-21T02:59:59Z'))).toBe(true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('collects the latest eligible day despite a failed day from the previous month', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-daily-priority-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    store.update({ recentFrom: '2026-12-31' })
    const queries: string[] = []
    let eventsRequests = 0
    let failOld = true
    const client = () => new GitHubRest({ sleep: async () => {}, transport: async input => {
      const url = new URL(String(input))
      if (url.pathname === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (url.pathname.endsWith('/events/public')) { eventsRequests++; return json([]) }
      const query = url.searchParams.get('q') ?? ''
      queries.push(query)
      if (failOld && query.includes('2026-12-31T03:00:00Z')) return new Response(null, { status: 503 })
      return json({ total_count: 0, incomplete_results: false, items: [] })
    } })

    const first = await synchronize(store, client(), 'recent', {}, Date.parse('2027-01-01T12:00:00Z'))
    expect(first.failed).toBe(true)
    queries.length = 0
    eventsRequests = 0
    const next = await synchronize(store, client(), 'recent', {}, Date.parse('2027-01-02T12:00:00Z'))
    expect(next.failed).toBe(true)
    expect(queries[0]).toContain('2027-01-01T03:00:00Z..2027-01-02T02:59:59Z')
    expect(queries.some(query => query.includes('2026-12-31T03:00:00Z..2027-01-01T02:59:59Z'))).toBe(true)
    expect(next.snapshot.manifest.collector.settled['rest-search']).toEqual([{ from: '2027-01-01', to: '2027-01-01' }])
    expect(eventsRequests).toBe(1)

    failOld = false
    queries.length = 0
    const recovered = await synchronize(store, client(), 'recent', {}, Date.parse('2027-01-03T12:00:00Z'))
    expect(recovered.failed).toBe(false)
    expect(queries[0]).toContain('2027-01-02T03:00:00Z..2027-01-03T02:59:59Z')
    expect(queries.some(query => query.includes('2026-12-31T03:00:00Z..2027-01-01T02:59:59Z'))).toBe(true)
    expect(recovered.snapshot.manifest.collector.settled['rest-search']).toEqual([{ from: '2026-12-31', to: '2027-01-02' }])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('recovers older and newer pending Events dates in one feed poll without processing the settled day between them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-disjoint-days-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    store.update({ recentFrom: '2026-12-19', settled: {
      'rest-events': [{ from: '2026-12-20', to: '2026-12-20' }],
      'rest-search': [{ from: '2026-12-19', to: '2026-12-21' }],
    } })
    const calls: string[] = []
    const client = new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      calls.push(path)
      if (path === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (path.endsWith('/events/public')) return json([21, 20, 19].map(day => ({
        id: String(day), type: 'WatchEvent', actor: renan, created_at: `2026-12-${day}T12:00:00Z`,
        repo: { id: day === 20 ? 43 : 42, name: day === 20 ? 'example/settled' : repo.full_name }, payload: { action: 'started' },
      })))
      if (path === '/repos/example/project') return json(repo)
      throw new Error('Closed day should not be processed')
    } })

    const result = await synchronize(store, client, 'recent', {}, Date.parse('2026-12-22T12:00:00Z'))
    expect(result.failed).toBe(false)
    expect(result.snapshot.events.map(event => event.localDate)).toEqual(['2026-12-21', '2026-12-19'])
    expect(result.snapshot.manifest.collector.settled['rest-events']).toEqual([{ from: '2026-12-19', to: '2026-12-21' }])
    expect(calls.filter(path => path.endsWith('/events/public'))).toHaveLength(1)
    expect(calls).not.toContain('/repos/example/settled')
    expect(calls.some(path => path.startsWith('/search/'))).toBe(false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('backs off secondary 403 responses without exhausting transport and distinguishes an access denial', async () => {
  let now = 1000
  let calls = 0
  const client = new GitHubRest({ now: () => now, transport: async () => {
    calls++
    if (calls === 1) return new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }), { status: 403, headers: { 'x-ratelimit-remaining': '40' } })
    return json([])
  } })
  await expect(client.request('/search/issues')).rejects.toThrow('HTTP 403')
  expect(client.retryAt).toBe(61000)
  await expect(client.request('/search/commits')).rejects.toThrow('HTTP 429')
  expect(calls).toBe(1)
  now = 61000
  await client.request('/search/commits')
  expect(calls).toBe(2)

  const denied = new GitHubRest({ transport: async () => new Response(JSON.stringify({ message: 'Resource not accessible' }), { status: 403 }) })
  await expect(denied.request('/search/issues')).rejects.toThrow('HTTP 403')
  expect(denied.retryAt).toBe(0)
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
      if (url.pathname === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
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
    const result = await synchronize(store, client, 'recent', {}, Date.parse('2026-12-20T18:00:00Z'))
    expect(result.failed).toBe(false)
    expect(result.snapshot.events.map(event => event.timestamp)).toEqual([timestamps[2], timestamps[1]])
    expect(calls).not.toContain('/repos/example/project/pulls/1')
    expect(calls).not.toContain('/repos/example/project/pulls/4')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('reports unresolved conflicting official identity and leaves the affected day pending while preserving another successful source', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-identity-conflict-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const original = { id: '900', type: 'WatchEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-12-19T10:00:00Z', payload: { action: 'started' } }
    const client = (conflict: boolean) => new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (path.endsWith('/events/public')) return json([conflict ? { ...original, created_at: '2026-12-20T10:00:00Z', repo: { id: 43, name: 'example/other' } } : original])
      if (path === '/repos/example/project') return json(repo)
      if (path === '/repos/example/other') return json({ ...repo, id: 43, full_name: 'example/other', html_url: 'https://github.com/example/other' })
      return json({ total_count: 0, incomplete_results: false, items: [] })
    } })
    await synchronize(store, client(false), parsePeriod(new URLSearchParams('date=2026-12-19'), ''), {}, Date.parse('2026-12-20T12:00:00Z'))
    store.update({ recentFrom: '2026-12-20' })

    const result = await synchronize(store, client(true), 'recent', {}, Date.parse('2026-12-21T18:00:00Z'))
    expect(result.failed).toBe(true)
    expect(result.snapshot.events.map(event => event.repository.id)).toEqual([42])
    expect(result.snapshot.manifest.gaps).toContain('Unresolved event identity conflict')
    expect(result.snapshot.manifest.collector.settled['rest-events']).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
    expect(result.snapshot.manifest.collector.settled['rest-search']).toEqual([{ from: '2026-12-19', to: '2026-12-20' }])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('retries an unfinished push comparison and adds an older authored child without reopening its day', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-compare-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    store.update({ recentFrom: '2026-12-19', settled: {
      'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }],
      'rest-search': [{ from: '2026-12-19', to: '2026-12-19' }],
    } })
    const before = 'a'.repeat(40)
    const head = 'b'.repeat(40)
    const older = 'c'.repeat(40)
    const push = { id: '900', type: 'PushEvent', actor: renan, repo: { id: 42, name: 'example/project' },
      created_at: '2026-12-20T10:00:00Z', payload: { ref: 'refs/heads/feature', before, head } }
    let fail = true
    const calls: string[] = []
    const client = () => new GitHubRest({ sleep: async () => {}, transport: async input => {
      const url = new URL(String(input))
      calls.push(url.pathname)
      if (url.pathname === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (url.pathname.endsWith('/events/public')) return json([push])
      if (url.pathname === '/repos/example/project') return json(repo)
      if (url.pathname.includes('/compare/')) return fail ? new Response(null, { status: 503 }) : json({
        status: 'ahead', total_commits: 4, commits: [
          { sha: head, author: renan, commit: { author: { date: '2026-12-20T09:00:00Z' }, message: 'Contact public@example.test' }, html_url: 'https://github.com/example/project/commit/' + head },
          { sha: 'e'.repeat(40), author: { id: 'malformed' } },
          { sha: older, author: renan, commit: { author: { date: '2026-12-19T09:00:00Z' }, message: 'Earlier work' }, html_url: 'https://github.com/example/project/commit/' + older },
          { sha: 'd'.repeat(40), author: maintainer, commit: { author: { date: '2026-12-19T09:00:00Z' }, message: 'Someone else' } },
        ],
        files: [{ filename: 'src/cursor.ts', status: 'modified', additions: 2, deletions: 0, changes: 2, patch: '@@ -0,0 +1,2 @@ comparison diff' }],
      })
      return json({ total_count: 0, incomplete_results: false, items: [] })
    } })
    const first = await synchronize(store, client(), 'recent', {}, Date.parse('2026-12-21T12:00:00Z'))
    expect(first.failed).toBe(true)
    expect(first.snapshot.events.map(row => row.type)).toEqual(['push'])
    expect(first.snapshot.manifest.collector.settled['rest-events']).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
    fail = false
    calls.length = 0
    const retry = await synchronize(new SnapshotStore(root), client(), 'recent', {}, Date.parse('2026-12-21T18:00:00Z'))
    expect(retry.failed).toBe(false)
    expect(retry.snapshot.events.map(row => [row.type, row.localDate])).toEqual([
      ['push', '2026-12-20'], ['commit', '2026-12-20'], ['commit', '2026-12-19'],
    ])
    expect(retry.snapshot.events.find(row => row.type === 'commit' && row.resource.sha === head)?.subject).toBe('Contact public@example.test')
    const comparison = retry.snapshot.sources.find(capture => capture.kind === 'comparison' && Array.isArray(capture.record.commits) && capture.record.commits.length === 4)
    expect(comparison?.record.files).toEqual([{ filename: 'src/cursor.ts', status: 'modified', additions: 2, deletions: 0, changes: 2 }])
    const objects = join(root, 'source-objects')
    for (const file of readdirSync(objects)) expect(readFileSync(join(objects, file), 'utf8')).not.toContain('comparison diff')
    expect(calls.filter(path => path.startsWith('/search/'))).toEqual([])
    expect(retry.snapshot.manifest.collector.settled['rest-events']).toEqual([{ from: '2026-12-19', to: '2026-12-20' }])
    calls.length = 0
    await synchronize(store, client(), 'recent', {}, Date.parse('2026-12-21T19:00:00Z'))
    expect(calls).toEqual([])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('pauses and resumes missing historical Search slices while daily work and the display floor stay independent', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-history-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    store.update({ recentFrom: '2026-12-20', settled: { 'rest-search': [{ from: '2026-11-01', to: '2026-12-19' }] } })
    const queries: string[] = []
    const client = () => new GitHubRest({ transport: async input => {
      const url = new URL(String(input))
      if (url.pathname === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (url.pathname.endsWith('/events/public')) return json([])
      queries.push(url.searchParams.get('q') ?? '')
      return json({ total_count: 0, incomplete_results: false, items: [] })
    } })
    const run = (day: number, enabled?: string, from?: string) => synchronize(
      new SnapshotStore(root), client(), 'recent', {}, Date.parse('2026-12-' + day + 'T12:00:00Z'), { enabled, from },
    )
    const first = await run(21, 'true', '2020-01-15')
    expect(first.failed).toBe(false)
    expect(first.archiveManual).toBe(true)
    expect(queries).toHaveLength(8)
    expect(queries.slice(4).every(q => q.includes('2026-10-01T03:00:00Z..2026-11-01T02:59:59Z'))).toBe(true)
    queries.length = 0
    const paused = await run(22, 'false', '2020-01-15')
    expect(paused.snapshot.manifest.window).toEqual({ from: '2020-01-15', through: '2026-12-21' })
    expect(queries).toHaveLength(4)
    queries.length = 0
    await run(22, 'true', '2026-11-01')
    expect(queries).toEqual([])
    const resumed = await run(22, 'true', '2020-01-15')
    expect(queries).toHaveLength(4)
    expect(queries.every(q => q.includes('2026-09-01T03:00:00Z..2026-10-01T02:59:59Z'))).toBe(true)
    expect(resumed.snapshot.manifest.recentThrough).toBe('2026-12-21')
    queries.length = 0
    const invalid = await run(23, 'true', '2026-02-30')
    expect(invalid.configError).toContain('TIMELINE_HISTORY_FROM')
    expect(invalid.snapshot.manifest.window).toEqual(resumed.snapshot.manifest.window)
    expect(invalid.snapshot.manifest.recentThrough).toBe('2026-12-22')
    expect(queries).toHaveLength(4)
    const cleared = await run(23)
    expect(cleared.snapshot.manifest.window).toEqual({ from: null, through: '2026-12-22' })
    expect(cleared.snapshot.manifest.collector.settled['rest-search']).toEqual([{ from: '2026-09-01', to: '2026-12-22' }])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('preserves previous Events consultation evidence when historical Search reaches an expired feed window', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-history-coverage-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const previous = { source: 'rest-events' as const, from: '2026-10-01', to: '2026-10-15',
      status: 'partial' as const, reasons: ['events-capacity-limit', 'unsupported-action'] }
    store.update({ recentFrom: '2026-12-20', coverage: [previous], settled: {
      'rest-search': [{ from: '2026-11-01', to: '2026-12-19' }],
    } })

    const client = new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      throw new Error('Expired Events interval should not be requested')
    } })
    const result = await synchronize(store, client, 'recent', {}, Date.parse('2026-12-20T12:00:00Z'), { enabled: 'true', from: '2026-10-01' })
    expect(result.failed).toBe(false)
    const october = result.snapshot.manifest.months.find(month => month.month === '2026-10')
    expect(october?.coverage.filter(record => record.source === 'rest-events')).toEqual([
      previous,
      { source: 'rest-events', from: '2026-10-16', to: '2026-10-31', status: 'partial', reasons: ['events-missed-window', 'events-retention-limit'] },
    ])
    expect(result.snapshot.manifest.collector.settled['rest-events']).toEqual([{ from: '2026-10-01', to: '2026-10-31' }])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('settles an Events capacity limitation only on the dates whose available feed does not reach their beginning', async () => {
  const period = parsePeriod(new URLSearchParams('from=2026-12-18&to=2026-12-19'), '')
  const now = Date.parse('2026-12-20T12:00:00Z')
  const run = (oldest: string) => {
    const requests: string[] = []
    const client = new GitHubRest({ now: () => now, transport: async input => {
      const url = new URL(String(input))
      if (url.pathname === '/repos/example/project') return json(repo)
      const page = Number(url.searchParams.get('page') ?? 1)
      requests.push(String(page))
      const rows = Array.from({ length: 100 }, (_, index) => ({
        id: String(page * 100 + index), type: 'WatchEvent', actor: renan, repo: { id: 42, name: 'example/project' },
        created_at: page === 3 && index === 99 ? oldest : '2026-12-19T12:00:00Z', payload: { action: 'started' },
      }))
      const headers = new Headers()
      if (page < 3) headers.set('link', '<https://api.github.com/users/renanfranca/events/public?per_page=100&page=' + (page + 1) + '>; rel="next"')
      return new Response(JSON.stringify(rows), { headers })
    } })
    return { result: acquireEvents(client, period, undefined, now), requests }
  }

  const limited = run('2026-12-18T12:00:00Z')
  const result = await limited.result
  expect(result.failed).toBe(false)
  expect(result.settled).toEqual([{ from: '2026-12-18', to: '2026-12-19' }])
  expect(result.coverage.map(record => [record.from, record.to, record.status])).toEqual([
    ['2026-12-18', '2026-12-18', 'partial'], ['2026-12-19', '2026-12-19', 'consulted'],
  ])
  expect(limited.requests).toEqual(['1', '2', '3'])

  const complete = await run('2026-12-17T23:59:00Z').result
  expect(complete.coverage.map(record => [record.from, record.to, record.status])).toEqual([
    ['2026-12-18', '2026-12-19', 'consulted'],
  ])
})

it('retains a failed Events page polling deadline and leaves unfinished days pending', async () => {
  const period = parsePeriod(new URLSearchParams('from=2026-12-18&to=2026-12-19'), '')
  const now = Date.parse('2026-12-20T12:00:00Z')
  let calls = 0
  const client = new GitHubRest({ now: () => now, sleep: async () => {}, transport: async () => {
    calls++
    return new Response(null, { status: 503, headers: { 'x-poll-interval': '120' } })
  } })
  const first = await acquireEvents(client, period, undefined, now)
  expect(first.failed).toBe(true)
  expect(first.settled).toEqual([])
  expect(first.state).toEqual({ nextPollAt: now + 120000 })
  const before = calls
  const deferred = await acquireEvents(client, period, first.state, now + 60000)
  expect(deferred.failed).toBe(true)
  expect(deferred.settled).toEqual([])
  expect(calls).toBe(before)
})

it('persists the first eligible anchor before transport failure and recovers the earlier day on the next morning', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-first-day-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const failed = await synchronize(store, new GitHubRest({ sleep: async () => {}, transport: async () => new Response(null, { status: 503 }) }), 'recent', {}, Date.parse('2026-12-20T10:59:59Z'))
    expect(failed.failed).toBe(true)
    expect(failed.snapshot.manifest.collector.recentFrom).toBe('2026-12-18')
    expect(failed.snapshot.manifest.collector.settled).toEqual({})
    const queries: string[] = []
    const next = await synchronize(new SnapshotStore(root), new GitHubRest({ transport: async input => {
      const url = new URL(String(input))
      if (url.pathname === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (url.pathname.endsWith('/events/public')) return json([])
      queries.push(url.searchParams.get('q') ?? '')
      return json({ total_count: 0, incomplete_results: false, items: [] })
    } }), 'recent', {}, Date.parse('2026-12-21T12:00:00Z'))
    expect(next.failed).toBe(false)
    expect(queries).toHaveLength(8)
    expect(queries.slice(0, 4).every(query => query.includes('2026-12-20T03:00:00Z..2026-12-21T02:59:59Z'))).toBe(true)
    expect(queries.slice(4).every(query => query.includes('2026-12-18T03:00:00Z..2026-12-20T02:59:59Z'))).toBe(true)
    expect(next.snapshot.manifest.recentThrough).toBe('2026-12-20')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('captures a historically public action with its complete original record without current repository access', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-original-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const raw = { id: '990', type: 'IssuesEvent', actor: renan, repo: { id: 42, name: 'example/project' },
      created_at: '2026-12-19T12:00:00Z', public: true,
      payload: { action: 'opened', issue: { number: 8, user: renan, title: 'Contact public@example.test', body: 'Original description', labels: [{ name: 'help' }] } } }
    const client = new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (path.endsWith('/events/public')) return json([raw])
      if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      throw new Error('Unexpected detail request')
    }, sleep: async () => {} })

    const result = await synchronize(store, client, 'recent', {}, Date.parse('2026-12-20T12:00:00Z'))
    expect(result.failed).toBe(false)
    expect(result.snapshot.events.map(event => event.subject)).toEqual(['Contact public@example.test'])
    expect(result.snapshot.sources.map(source => source.record)).toEqual([raw])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('recovers legacy evidence only with enabled history and persists later public observations separately from settled days', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-legacy-original-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const legacy = await normalizeEvent(new GitHubRest({ transport: async () => json(pr) }), {
      id: '901', type: 'PullRequestEvent', actor: renan, repo: { id: 42, name: 'example/project' },
      created_at: pr.created_at, payload: { action: 'opened', pull_request: pr },
    }, 'gharchive')
    const baseline = store.update({ events: legacy.events, recentFrom: '2026-12-19',
      settled: { 'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }],
        'rest-search': [{ from: '2026-11-30', to: '2026-12-19' }] } })
    const { version, lastUpdated, window, recentThrough, months, gaps, collector } = baseline.manifest
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(root, 'manifest.json'), JSON.stringify({ version, lastUpdated, window, recentThrough, months, gaps, collector, storageVersion: 3 }))
    store.migrate()
    const calls: string[] = []
    const client = () => new GitHubRest({ transport: async (input, init) => {
      const path = new URL(String(input)).pathname
      calls.push(path)
      if (path.endsWith('/events/public')) return json([])
      if (path.startsWith('/repos/')) expect(new Headers(init?.headers).has('authorization')).toBe(false)
      if (path === '/repos/example/project') return json(repo)
      if (path === '/repos/example/project/pulls/7') return json({ ...pr, body: 'Later public observation' })
      if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      return new Response(null, { status: 404 })
    }, token: 'test-token' })
    const now = Date.parse('2026-12-20T12:00:00Z')
    await synchronize(store, client(), 'recent', {}, now, { enabled: 'false' })
    expect(calls).toEqual([])
    const recovered = await synchronize(store, client(), 'recent', {}, now, { enabled: 'true', from: '2026-11-30' })
    expect(recovered.failed).toBe(false)
    expect(recovered.snapshot.events).toEqual(baseline.events)
    expect(recovered.snapshot.manifest.collector.settled).toEqual(baseline.manifest.collector.settled)
    expect(recovered.snapshot.sources.some(source => source.kind === 'later-recovery' && source.record.body === 'Later public observation')).toBe(true)
    expect(Object.values(recovered.snapshot.manifest.legacySources)).toEqual(['recovered'])
    calls.length = 0
    await synchronize(new SnapshotStore(root), client(), 'recent', {}, now, { enabled: 'true', from: '2026-11-30' })
    expect(calls).toEqual([])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('preserves original numeric precision in public evidence while processing other valid records', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-precision-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const raw = { id: '990', type: 'WatchEvent', actor: renan, repo: { id: 42, name: 'example/project' },
      created_at: '2026-12-19T12:00:00Z', payload: { action: 'started' } }
    const exact = JSON.stringify(raw).replace('"action":"started"', '"action":"started","large":9007199254740993,"fraction":0.123456789012345678901,"__proto__":{"value":true}')
    const client = new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (path.endsWith('/events/public')) return new Response('[' + exact + ',' + JSON.stringify({ ...raw, id: '991' }) + ']')
      if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      return new Response(null, { status: 404 })
    } })
    const result = await synchronize(store, client, 'recent', {}, Date.parse('2026-12-20T12:00:00Z'))
    expect(result.failed).toBe(false)
    expect(result.snapshot.events).toHaveLength(2)
    const source = result.snapshot.sources.find(capture => capture.identity === '990')!
    const { readFileSync } = await import('node:fs')
    const bytes = readFileSync(join(root, 'source-objects', source.digest + '.json'), 'utf8')
    expect(bytes).toContain('9007199254740993')
    expect(bytes).toContain('0.123456789012345678901')
    expect(bytes).toContain('"__proto__"')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('settles a public action with a factual fallback after anonymous optional detail fails', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-fallback-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const raw = { id: '990', type: 'IssuesEvent', actor: renan, repo: { id: 42, name: 'example/project' },
      created_at: '2026-12-19T12:00:00Z', payload: { action: 'opened', issue: { number: 8 } } }
    const calls: string[] = []
    const client = () => new GitHubRest({ token: 'fixture-token', transport: async (input, init) => {
      const path = new URL(String(input)).pathname
      calls.push(path)
      if (path === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (path.endsWith('/events/public')) return json([raw])
      if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      expect(new Headers(init?.headers).has('authorization')).toBe(false)
      return new Response(null, { status: 429, headers: { 'retry-after': '3600' } })
    } })
    const now = Date.parse('2026-12-20T12:00:00Z')
    const result = await synchronize(store, client(), 'recent', {}, now)
    expect(result.failed).toBe(false)
    expect(result.snapshot.events[0].subject).toBe('Issue #8')
    expect(result.snapshot.manifest.months[0].coverage.some(coverage => coverage.reasons.includes('optional-detail-unavailable'))).toBe(true)
    expect(result.snapshot.sources.map(source => source.record)).toEqual([raw])
    expect(result.context).toMatchObject({ captured: 0, pending: 1 })
    calls.length = 0
    const retry = await synchronize(new SnapshotStore(root), client(), 'recent', {}, now)
    expect(calls).toEqual(['/repos/example/project'])
    expect(retry.context).toMatchObject({ pending: 1 })
    expect(retry.snapshot.sources.map(source => source.record)).toEqual([raw])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('records terminal legacy gaps, retries transient failures and preserves other recovered evidence after restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-legacy-gaps-'))
  try {
    const { opening } = await import('../fixtures/activity')
    const { writeFileSync } = await import('node:fs')
    const store = new SnapshotStore(root)
    store.initialize()
    const events = [8, 9, 10].map(number => opening({
      id: 'repo:42:pr_opened:' + number, resource: { number }, url: 'https://github.com/example/project/pull/' + number,
      sourceRefs: [{ source: 'rest-search', id: 'pr_opened:' + number }],
    }))
    const initial = store.update({ events, recentFrom: '2026-12-19', settled: {
      'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }],
      'rest-search': [{ from: '2026-11-30', to: '2026-12-19' }],
    } })
    const { version, lastUpdated, window, recentThrough, months, gaps, collector } = initial.manifest
    writeFileSync(join(root, 'manifest.json'), JSON.stringify({ version, lastUpdated, window, recentThrough, months, gaps, collector, storageVersion: 3 }))
    store.migrate()
    let unavailable = true
    const calls: string[] = []
    const client = () => new GitHubRest({ sleep: async () => {}, transport: async input => {
      const path = new URL(String(input)).pathname
      calls.push(path)
      if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      if (path === '/repos/example/project') return json(repo)
      if (path.endsWith('/pulls/8')) return new Response(null, { status: 404 })
      if (path.endsWith('/pulls/9') && unavailable) return new Response(null, { status: 503 })
      if (path.endsWith('/pulls/10') || path.endsWith('/pulls/9')) return json({ ...pr, number: Number(path.split('/').at(-1)) })
      return new Response(null, { status: 404 })
    } })
    const config = { enabled: 'true', from: '2026-11-30' }
    const now = Date.parse('2026-12-20T12:00:00Z')
    const first = await synchronize(store, client(), 'recent', {}, now, config)
    expect(first.failed).toBe(true)
    expect(first.snapshot.events).toEqual(initial.events)
    expect(Object.values(first.snapshot.manifest.legacySources).sort()).toEqual(['missing', 'recovered', 'unavailable'])
    unavailable = false
    calls.length = 0
    const second = await synchronize(new SnapshotStore(root), client(), 'recent', {}, now + 3600000, config)
    expect(second.failed).toBe(false)
    expect(second.snapshot.events).toEqual(initial.events)
    expect(Object.values(second.snapshot.manifest.legacySources).sort()).toEqual(['recovered', 'recovered', 'unavailable'])
    expect(calls.filter(path => path.includes('/pulls/'))).toEqual(['/repos/example/project/pulls/9'])
    calls.length = 0
    await synchronize(store, client(), 'recent', {}, now + 7200000, config)
    expect(calls).toEqual([])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it.each(['together', 'search-first', 'events-first'])('reconciles an issue with unavailable repository metadata (%s)', async order => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-provisional-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const timestamp = '2026-12-19T12:00:00Z'
    const hit = { number: 8, user: renan, title: 'Search title', created_at: timestamp, repository_url: 'https://api.github.com/repos/example/project', body: 'Original search body' }
    const raw = { id: '800', type: 'IssuesEvent', actor: renan, repo: { id: 42, name: 'Example/Project' }, created_at: timestamp,
      payload: { action: 'opened', issue: { number: 8, title: 'Events title', created_at: timestamp, body: 'Original feed body' } } }
    const calls: string[] = []
    const client = (search: boolean, events: boolean) => new GitHubRest({ token: 'fixture-token', transport: async (input, init) => {
      const url = new URL(String(input))
      calls.push(url.pathname)
      if (url.pathname === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (url.pathname.endsWith('/events/public')) return json(events ? [raw] : [])
      if (url.pathname.startsWith('/search/')) {
        const items = search && url.searchParams.get('q')?.includes('is:issue') ? [hit] : []
        return json({ total_count: items.length, incomplete_results: false, items })
      }
      expect(new Headers(init?.headers).has('authorization')).toBe(false)
      return new Response(null, { status: 429, headers: { 'retry-after': '3600' } })
    } })
    const now = Date.parse('2026-12-20T12:00:00Z')
    const period = parsePeriod(new URLSearchParams('date=2026-12-19'), '')
    const first = await synchronize(store, client(order !== 'events-first', order !== 'search-first'), 'recent', {}, now)
    expect(first.failed).toBe(false)
    if (order !== 'events-first') expect(calls).toContain('/repos/example/project')
    const result = order === 'together' ? first : await synchronize(new SnapshotStore(root), client(order === 'events-first', order === 'search-first'), period, {}, now)
    expect(result.failed).toBe(false)
    expect(result.snapshot.events).toHaveLength(1)
    expect(result.snapshot.events[0]).toMatchObject({ id: 'repo:42:issue_opened:8', subject: order === 'events-first' ? 'Events title' : 'Search title', timestamp,
      sourceRefs: [{ source: 'rest-events', id: '800' }, { source: 'rest-search', id: 'issue_opened:8' }] })
    expect(result.snapshot.sources.map(capture => capture.record)).toEqual(expect.arrayContaining([hit, raw]))
    expect(result.snapshot.sources).toHaveLength(2)
    const restarted = new SnapshotStore(root)
    expect(restarted.rebuild().events).toEqual(result.snapshot.events)
    expect(restarted.export({ from: period.from, to: period.to }).records.every(record => record.provenance.every(value =>
      (value as { logicalIds: string[] }).logicalIds.includes('repo:42:issue_opened:8')))).toBe(true)
    const target = join(root, 'public')
    restarted.prepare(target)
    const { readFileSync } = await import('node:fs')
    expect(JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf8')).months[0].count).toBe(1)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it.each(['search-first', 'events-first'])('keeps removed provisional or numeric issues excluded across source replay (%s)', async order => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-provisional-removal-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const timestamp = '2026-12-19T12:00:00Z'
    const hit = { number: 8, user: renan, title: 'Removed issue', created_at: timestamp, repository_url: 'https://api.github.com/repos/example/project' }
    const raw = { id: '800', type: 'IssuesEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: timestamp,
      payload: { action: 'opened', issue: { number: 8, title: 'Removed issue', created_at: timestamp } } }
    const other = { ...raw, id: '801', payload: { ...raw.payload, issue: { ...raw.payload.issue, number: 9, title: 'Other issue' } } }
    const reusedName = { ...raw, id: '802', repo: { ...raw.repo, id: 43 }, created_at: '2026-12-19T13:00:00Z',
      payload: { ...raw.payload, issue: { ...raw.payload.issue, title: 'Different repository', created_at: '2026-12-19T13:00:00Z' } } }
    const client = (search: boolean, events: unknown[]) => new GitHubRest({ token: 'fixture-token', transport: async input => {
      const url = new URL(String(input))
      if (url.pathname === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (url.pathname.endsWith('/events/public')) return json(events)
      if (url.pathname.startsWith('/search/')) {
        const items = search && url.searchParams.get('q')?.includes('is:issue') ? [hit] : []
        return json({ total_count: items.length, incomplete_results: false, items })
      }
      return new Response(null, { status: 429, headers: { 'retry-after': '3600' } })
    } })
    const now = Date.parse('2026-12-20T12:00:00Z')
    const period = parsePeriod(new URLSearchParams('date=2026-12-19'), '')
    const first = await synchronize(store, client(order === 'search-first', order === 'events-first' ? [raw] : []), 'recent', {}, now)
    expect(first.failed).toBe(false)
    expect(first.snapshot.events).toHaveLength(1)
    const removed = first.snapshot.events[0].id
    expect(removed).toBe(order === 'search-first' ? 'repo:example/project:issue_opened:8' : 'repo:42:issue_opened:8')
    store.remove(removed)

    const replay = await synchronize(new SnapshotStore(root), client(order === 'events-first', order === 'search-first' ? [raw, other, reusedName] : [other, reusedName]), period, {}, now)
    expect(replay.failed).toBe(false)
    const restarted = new SnapshotStore(root)
    const expected = ['repo:42:issue_opened:9', 'repo:43:issue_opened:8']
    expect(restarted.rebuild().events.map(event => event.id).sort()).toEqual(expected)
    expect(restarted.remove(removed).events.map(event => event.id).sort()).toEqual(expected)
    expect(restarted.validate().sources.map(source => source.record)).toEqual(expect.arrayContaining([hit, raw, other, reusedName]))
    const exported = restarted.export({ from: period.from, to: period.to })
    expect(exported.events.map(event => event.id).sort()).toEqual(expected)
    expect(exported.records.map(record => record.record)).toEqual(expect.arrayContaining([other, reusedName]))
    expect(exported.records.map(record => record.record)).not.toContainEqual(hit)
    expect(exported.records.map(record => record.record)).not.toContainEqual(raw)
    const target = join(root, 'public')
    restarted.prepare(target)
    const { readFileSync } = await import('node:fs')
    expect(JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf8')).months[0].count).toBe(2)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('retains all complete Search records from a legacy day even when more than twelve actions lack originals', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-legacy-complete-day-'))
  try {
    const { opening } = await import('../fixtures/activity')
    const { writeFileSync } = await import('node:fs')
    const now = Date.parse('2026-12-20T12:00:00Z')
    const store = new SnapshotStore(root)
    store.initialize()
    const events = Array.from({ length: 13 }, (_, index) => opening({
      id: 'repo:42:pr_opened:' + (index + 1), resource: { number: index + 1 }, url: 'https://github.com/example/project/pull/' + (index + 1),
      sourceRefs: [{ source: 'rest-search', id: 'pr_opened:' + (index + 1) }],
    }))
    const initial = store.update({ events, recentFrom: '2026-12-19', recentEligible: '2026-12-19', settled: {
      'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }],
      'rest-search': [{ from: '2026-11-30', to: '2026-12-19' }],
    } })
    const { version, lastUpdated, window, recentThrough, months, gaps, collector } = initial.manifest
    writeFileSync(join(root, 'manifest.json'), JSON.stringify({ version, lastUpdated, window, recentThrough, months, gaps, collector, storageVersion: 3 }))
    store.migrate()
    const records = events.map((_, index) => ({ number: index + 1, user: renan, created_at: pr.created_at,
      title: 'Later title ' + index, repository_url: 'https://api.github.com/repos/example/project',
      pull_request: { html_url: 'https://github.com/example/project/pull/' + (index + 1) },
      body: 'Complete public description ' + index, labels: [{ name: 'bug', color: 'abcdef' }], nested: { values: [index, null, true] },
    }))
    const calls: string[] = []
    const client = new GitHubRest({ transport: async input => {
      const url = new URL(String(input))
      const query = url.searchParams.get('q') ?? url.pathname
      calls.push(query)
      if (url.pathname.startsWith('/search/')) {
        const items = query.includes('is:pr') && query.includes('created:') ? records : []
        return json({ total_count: items.length, incomplete_results: false, items })
      }
      throw new Error('Unexpected detail lookup')
    } })
    const config = { enabled: 'true', from: '2026-11-30' }
    const before = Date.now()
    const result = await synchronize(store, client, 'recent', {}, now, config)
    expect(result.failed).toBe(false)
    expect(calls).toHaveLength(4)
    expect(calls.every(query => query.includes('2026-11-30T03:00:00Z..2026-12-01T02:59:59Z'))).toBe(true)
    expect(result.snapshot.events).toEqual(initial.events)
    expect(Object.values(result.snapshot.manifest.legacySources)).toEqual(Array(13).fill('recovered'))
    expect(result.snapshot.sources.map(source => source.record)).toEqual(expect.arrayContaining(records))
    expect(new Set(result.snapshot.sources.map(source => source.digest)).size).toBe(13)
    expect(result.snapshot.sources.every(source => source.kind === 'later-recovery' && Date.parse(source.capturedAt) >= before && Date.parse(source.capturedAt) <= Date.now())).toBe(true)
    expect(result.snapshot.manifest.collector.settled).toEqual(collector.settled)
    expect(result.snapshot.manifest.recentThrough).toBe(recentThrough)
    const forbiddenCalls: string[] = []
    const restarted = await synchronize(new SnapshotStore(root), new GitHubRest({ transport: async input => {
      forbiddenCalls.push(String(input))
      throw new Error('Network forbidden')
    }, sleep: async () => {} }), 'recent', {}, now, config)
    expect(restarted.failed).toBe(false)
    expect(forbiddenCalls).toEqual([])
    expect(restarted.snapshot.sources).toEqual(result.snapshot.sources)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it.each([false, true])('keeps discoveries, removed originals and unresolved evidence from a settled legacy Search day (incomplete=%s)', async incomplete => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-legacy-discovery-'))
  try {
    const { opening } = await import('../fixtures/activity')
    const { writeFileSync, readFileSync } = await import('node:fs')
    const store = new SnapshotStore(root)
    store.initialize()
    const initial = store.update({ events: [opening(), opening({
      id: 'repo:42:pr_opened:9', resource: { number: 9 }, url: 'https://github.com/example/project/pull/9',
      sourceRefs: [{ source: 'rest-search', id: 'pr_opened:9' }],
    })], recentFrom: '2026-12-19', recentEligible: '2026-12-19', settled: {
      'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }],
      'rest-search': [{ from: '2026-11-30', to: '2026-12-19' }],
    } })
    const { version, lastUpdated, window, recentThrough, months, gaps, collector } = initial.manifest
    writeFileSync(join(root, 'manifest.json'), JSON.stringify({ version, lastUpdated, window, recentThrough, months, gaps, collector, storageVersion: 3 }))
    store.migrate()
    if (incomplete) store.remove('repo:42:pr_opened:9')
    let removedDuringQuery = incomplete
    const records = [7, 8, 9].map(number => ({ ...pr, number, title: 'Later title ' + number,
      repository_url: 'https://api.github.com/repos/example/project', html_url: 'https://github.com/example/project/pull/' + number,
      body: 'Full body ' + number, pull_request: { html_url: 'https://github.com/example/project/pull/' + number } }))
    const unresolved = { user: renan, created_at: pr.created_at, title: 'Missing stable resource identity', nested: { full: true } }
    const calls: string[] = []
    let broken = incomplete
    const client = () => new GitHubRest({ sleep: async () => {}, transport: async input => {
      const url = new URL(String(input))
      const query = url.searchParams.get('q') ?? url.pathname
      calls.push(query)
      if (url.pathname.startsWith('/search/')) {
        if (!removedDuringQuery) {
          new SnapshotStore(root).remove('repo:42:pr_opened:9')
          removedDuringQuery = true
        }
        const items = query.includes('is:pr') && query.includes('created:') ? [...records, ...(broken ? [unresolved] : [])] : []
        return json({ total_count: items.length, incomplete_results: false, items })
      }
      throw new Error('Unexpected detail request')
    } })
    const config = { enabled: 'true', from: '2026-11-30' }
    const now = Date.parse('2026-12-20T12:00:00Z')
    const result = await synchronize(store, client(), 'recent', {}, now, config)
    expect(result.failed).toBe(incomplete)
    expect(calls).toHaveLength(4)
    expect(result.snapshot.events.map(event => event.id).sort()).toEqual(['repo:42:pr_opened:7', 'repo:example/project:pr_opened:8'])
    expect(result.snapshot.events.find(event => event.id === 'repo:42:pr_opened:7')).toMatchObject({ subject: 'Add timeline', timestamp: pr.created_at })
    expect(result.snapshot.sources.map(source => source.record)).toEqual(expect.arrayContaining(records))
    if (incomplete) expect(result.snapshot.sources.find(source => source.record.title === unresolved.title)).toMatchObject({ record: unresolved, events: [], retryable: true, gaps: ['unverified-resource'] })
    expect(result.snapshot.manifest.collector.settled).toEqual(collector.settled)
    expect(result.snapshot.manifest.recentThrough).toBe(recentThrough)
    const restarted = new SnapshotStore(root)
    expect(restarted.rebuild().events).toEqual(result.snapshot.events)
    const exported = restarted.export({ from: '2026-11-30', to: '2026-11-30' })
    expect(exported.records.map(record => record.record)).toEqual(expect.arrayContaining(records.slice(0, 2)))
    expect(exported.records.map(record => record.record)).not.toContainEqual(records[2])
    const target = join(root, 'public')
    restarted.prepare(target)
    expect(JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf8')).months[0].count).toBe(2)
    calls.length = 0
    broken = false
    const retry = await synchronize(restarted, client(), 'recent', {}, now + 3600000, config)
    expect(retry.failed).toBe(false)
    expect(calls).toHaveLength(incomplete ? 4 : 0)
    expect(retry.snapshot.events).toEqual(result.snapshot.events)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('continues bounded complementary legacy resource lookups after a completed source consultation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-legacy-bounded-details-'))
  try {
    const { opening } = await import('../fixtures/activity')
    const { writeFileSync } = await import('node:fs')
    const store = new SnapshotStore(root)
    store.initialize()
    const events = Array.from({ length: 15 }, (_, index) => opening({
      id: 'repo:42:pr_opened:' + (index + 1), resource: { number: index + 1 },
      sourceRefs: [{ source: 'rest-search', id: 'pr_opened:' + (index + 1) }],
      url: 'https://github.com/example/project/pull/' + (index + 1),
    }))
    const initial = store.update({ events, recentFrom: '2026-12-19', recentEligible: '2026-12-19', settled: {
      'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }],
      'rest-search': [{ from: '2026-11-30', to: '2026-12-19' }],
    } })
    const { version, lastUpdated, window, recentThrough, months, gaps, collector } = initial.manifest
    writeFileSync(join(root, 'manifest.json'), JSON.stringify({ version, lastUpdated, window, recentThrough, months, gaps, collector, storageVersion: 3 }))
    store.migrate()
    const record = { ...pr, number: 1, repository_url: 'https://api.github.com/repos/example/project', body: 'Complete Search record' }
    let transient = true
    const calls: string[] = []
    const client = () => new GitHubRest({ sleep: async () => {}, transport: async input => {
      const url = new URL(String(input))
      calls.push(url.pathname)
      if (url.pathname.startsWith('/search/')) {
        const query = url.searchParams.get('q') ?? ''
        const items = query.includes('is:pr') && query.includes('created:') ? [record] : []
        return json({ total_count: items.length, incomplete_results: false, items })
      }
      if (url.pathname === '/repos/example/project') return json(repo)
      const number = Number(url.pathname.split('/').at(-1))
      if (number === 10) return new Response(null, { status: 404 })
      if (number === 11 && transient) return new Response(null, { status: 503 })
      return json({ ...pr, number, body: 'Detail ' + number })
    } })
    const config = { enabled: 'true', from: '2026-11-30' }
    const now = Date.parse('2026-12-20T12:00:00Z')
    const first = await synchronize(store, client(), 'recent', {}, now, config)
    expect(first.failed).toBe(true)
    expect(calls.filter(path => path.startsWith('/search/'))).toHaveLength(4)
    const details = [...new Set(calls.filter(path => path.includes('/pulls/')))]
    expect(details).toHaveLength(12)
    expect(details).not.toContain('/repos/example/project/pulls/1')
    expect(first.snapshot.sources.map(source => source.record)).toContainEqual(record)
    expect(Object.values(first.snapshot.manifest.legacySources).filter(status => status === 'missing')).toHaveLength(3)
    transient = false
    calls.length = 0
    const second = await synchronize(new SnapshotStore(root), client(), 'recent', {}, now + 3600000, config)
    expect(second.failed).toBe(false)
    expect(calls.filter(path => path.startsWith('/search/'))).toEqual([])
    expect(calls.filter(path => path.includes('/pulls/'))).toHaveLength(3)
    expect(calls).toContain('/repos/example/project/pulls/11')
    expect(calls).not.toContain('/repos/example/project/pulls/10')
    expect(Object.values(second.snapshot.manifest.legacySources).sort()).toEqual([...Array(14).fill('recovered'), 'unavailable'])
    expect(second.snapshot.events).toEqual(initial.events)
    expect(second.snapshot.manifest.collector.settled).toEqual(collector.settled)
    expect(second.snapshot.manifest.recentThrough).toBe(recentThrough)
    calls.length = 0
    await synchronize(new SnapshotStore(root), client(), 'recent', {}, now + 7200000, config)
    expect(calls).toEqual([])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('retains all relevant Events recovery records and their eligible older child actions without reopening settled days', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-legacy-feed-'))
  try {
    const { writeFileSync } = await import('node:fs')
    const store = new SnapshotStore(root)
    store.initialize()
    const star = { id: '901', type: 'WatchEvent', actor: renan, repo: { id: 42, name: 'example/project' },
      created_at: '2026-11-30T13:00:00Z', payload: { action: 'started', nested: { public: true } } }
    const legacy = await normalizeEvent(new GitHubRest({ transport: async () => { throw new Error('Network forbidden') } }), star, 'gharchive')
    const initial = store.update({ events: legacy.events, recentFrom: '2026-12-19', recentEligible: '2026-12-19', settled: {
      'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }],
      'rest-search': [{ from: '2026-11-29', to: '2026-12-19' }],
    } })
    const { version, lastUpdated, window, recentThrough, months, gaps, collector } = initial.manifest
    writeFileSync(join(root, 'manifest.json'), JSON.stringify({ version, lastUpdated, window, recentThrough, months, gaps, collector, storageVersion: 3 }))
    store.migrate()
    const commit = (sha: string, date: string) => ({ sha, author: renan, commit: { author: { date }, message: 'Original commit', nested: [1, 2] } })
    const push = { ...star, id: '902', type: 'PushEvent', payload: { ref: 'refs/heads/main', commits: [
      commit('a'.repeat(40), '2026-11-29T12:00:00Z'),
      commit('b'.repeat(40), '2026-11-28T12:00:00Z'),
    ] } }
    const calls: string[] = []
    const client = () => new GitHubRest({ sleep: async () => {}, transport: async input => {
      const path = new URL(String(input)).pathname
      calls.push(path)
      if (path.endsWith('/events/public')) return new Response(JSON.stringify([star, push]), { headers: { 'x-poll-interval': '3600' } })
      throw new Error('Unexpected lookup')
    } })
    const config = { enabled: 'true', from: '2026-11-29' }
    const now = Date.parse('2026-12-20T12:00:00Z')
    const deferred = await synchronize(store, client(), 'recent', { poll: { nextPollAt: now + 1000 } }, now, config)
    expect(deferred.snapshot.sources).toEqual([])
    expect(calls).toEqual([])
    const recovered = await synchronize(new SnapshotStore(root), client(), 'recent', {}, now + 2000, config)
    expect(recovered.failed).toBe(false)
    expect(calls).toEqual(['/users/renanfranca/events/public'])
    expect(recovered.snapshot.events.map(event => event.id).sort()).toEqual(['event:901', 'event:902', 'repo:42:commit:' + 'a'.repeat(40)])
    expect(recovered.snapshot.events.find(event => event.type === 'commit')?.localDate).toBe('2026-11-29')
    expect(recovered.snapshot.sources.map(source => source.record)).toEqual(expect.arrayContaining([star, push]))
    expect(Object.values(recovered.snapshot.manifest.legacySources)).toEqual(['recovered'])
    expect(recovered.snapshot.manifest.collector.settled).toEqual(collector.settled)
    expect(recovered.snapshot.manifest.recentThrough).toBe(recentThrough)
    expect(new SnapshotStore(root).rebuild().events).toEqual(recovered.snapshot.events)
    calls.length = 0
    await synchronize(new SnapshotStore(root), client(), 'recent', {}, now + 3600000, config)
    expect(calls).toEqual([])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('reports a conflicting repeatable transition even when the two records claim the same official occurrence', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-transition-conflict-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const raw = { id: '800', type: 'IssuesEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-12-19T12:00:00Z',
      payload: { action: 'closed', issue: { number: 8, title: 'Issue 8' } } }
    const conflict = { ...raw, payload: { ...raw.payload, issue: { number: 9, title: 'Issue 9' } } }
    const client = (record: unknown) => new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (path.endsWith('/events/public')) return json([record])
      if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      throw new Error('Unexpected detail request')
    } })
    const period = parsePeriod(new URLSearchParams('date=2026-12-19'), '')
    const now = Date.parse('2026-12-20T12:00:00Z')
    const first = await synchronize(store, client(raw), period, {}, now)
    expect(first.failed).toBe(false)
    const result = await synchronize(new SnapshotStore(root), client(conflict), period, {}, now)
    expect(result.failed).toBe(true)
    expect(result.snapshot.events).toEqual(first.snapshot.events)
    expect(result.snapshot.sources.map(source => source.record)).toEqual(expect.arrayContaining([raw, conflict]))
    expect(result.snapshot.sources.find(source => (source.record.payload as { issue: { number: number } }).issue.number === 9))
      .toMatchObject({ events: [], retryable: true })
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('returns the anonymous rate limit deadline when a merged PR detail cannot be verified', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-public-limit-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const now = Date.parse('2026-12-20T12:00:00Z')
    const reset = now / 1000 + 3600
    const client = new GitHubRest({ token: 'test-token', now: () => now, sleep: async () => {}, transport: async (input, init) => {
      const url = new URL(String(input))
      const authenticated = 'Authorization' in Object(init?.headers)
      if (url.pathname === '/repos/example/project/pulls/7' && !authenticated) {
        return new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } })
      }
      if (url.pathname === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
      if (url.pathname.endsWith('/events/public')) return json([])
      if (url.pathname === '/repos/example/project') return json(repo)
      const query = url.searchParams.get('q') ?? ''
      const items = query.includes('merged:') ? [{ number: 7, user: renan, title: pr.title, repository_url: 'https://api.github.com/repos/example/project', pull_request: { merged_at: pr.merged_at } }] : []
      return json({ total_count: items.length, incomplete_results: false, items })
    } })

    const result = await synchronize(store, client, parsePeriod(new URLSearchParams('date=2026-11-30'), ''), {}, now)

    expect(result.failed).toBe(true)
    expect(result.state.publicRetryAt).toBe(reset * 1000)
    expect(result.snapshot.manifest.collector.settled['rest-search']).toBeUndefined()
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('honors a saved anonymous deadline without anonymous requests while authenticated requests continue', async () => {
  let now = Date.parse('2026-12-20T12:00:00Z')
  const seen: string[] = []
  const client = new GitHubRest({ token: 'test-token', publicRetryAt: now + 60000, now: () => now, transport: async (input, init) => {
    seen.push(('Authorization' in Object(init?.headers) ? 'authenticated ' : 'anonymous ') + new URL(String(input)).pathname)
    return json(repo)
  } })

  const anonymous = await client.request('/repos/example/project', true).catch(error => error)
  await client.request('/users/renanfranca')

  expect(anonymous).toBeInstanceOf(GitHubError)
  expect(anonymous.retryAt).toBe(now + 60000)
  expect(seen).toEqual(['authenticated /users/renanfranca'])

  now += 60001
  await client.request('/repos/example/project', true)

  expect(seen).toEqual(['authenticated /users/renanfranca', 'anonymous /repos/example/project'])
})
