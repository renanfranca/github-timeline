import { expect, it } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { KnownEvents } from '../../scripts/timeline/known-events'
import { synchronize } from '../../scripts/timeline/synchronize'
import { normalizeEvent } from '../../scripts/timeline/normalize'
import { reconcile } from '../../src/timeline/reconcile'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { renan, profile, maintainer, repo, pr, json } from '../fixtures/public-activity'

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
  }, 'gharchive', { known: new KnownEvents(original.events) })
  expect(requests).toEqual(['/repos/example/project/commits/' + nextSha])
  expect(result.events.map(event => [event.type, event.subject])).toEqual([
    ['push', 'refs/heads/main'], ['commit', 'Known subject'], ['commit', 'Commit ' + nextSha],
  ])
  expect(result.events[0].sourceRefs).toEqual([{ source: 'gharchive', id: '100' }, { source: 'rest-events', id: '100' }])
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
      if (url.pathname === '/users/renanfranca') return json(profile)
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
    const first = await synchronize(store, client(), 'recent', { now: Date.parse('2026-12-21T12:00:00Z') })
    expect(first.failed).toBe(true)
    expect(first.snapshot.events.map(row => row.type)).toEqual(['push'])
    expect(first.snapshot.manifest.collector.settled['rest-events']).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
    fail = false
    calls.length = 0
    const retry = await synchronize(new SnapshotStore(root), client(), 'recent', { now: Date.parse('2026-12-21T18:00:00Z') })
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
    await synchronize(store, client(), 'recent', { now: Date.parse('2026-12-21T19:00:00Z') })
    expect(calls).toEqual([])
  } finally { rmSync(root, { recursive: true, force: true }) }
})
