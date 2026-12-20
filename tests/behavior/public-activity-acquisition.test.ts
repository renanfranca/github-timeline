import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { KnownEvents } from '../../scripts/timeline/known-events'
import { acquireSearch, acquireEvents, synchronize } from '../../scripts/timeline/synchronize'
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
  expect(queries.some(query => query.includes('merged:2026-11-01T03:00:00Z..2026-12-01T02:59:59Z'))).toBe(true)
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
  expect(requests).toEqual(['/repos/example/project', '/repos/example/project/commits/' + nextSha])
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
        status: 'ahead', total_commits: 3, commits: [
          { sha: head, author: renan, commit: { author: { date: '2026-12-20T09:00:00Z' }, message: 'New work' }, html_url: 'https://github.com/example/project/commit/' + head },
          { sha: older, author: renan, commit: { author: { date: '2026-12-19T09:00:00Z' }, message: 'Earlier work' }, html_url: 'https://github.com/example/project/commit/' + older },
          { sha: 'd'.repeat(40), author: maintainer, commit: { author: { date: '2026-12-19T09:00:00Z' }, message: 'Someone else' } },
        ],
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
    expect(queries).toHaveLength(4)
    expect(queries.every(query => query.includes('2026-12-18T03:00:00Z..2026-12-21T02:59:59Z'))).toBe(true)
    expect(next.snapshot.manifest.recentThrough).toBe('2026-12-20')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
