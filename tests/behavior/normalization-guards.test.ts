import { expect, it } from 'vitest'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { KnownEvents, removalHashes } from '../../scripts/timeline/known-events'
import { normalizeEvent, normalizeSearch, safeSubject } from '../../scripts/timeline/normalize'
import { opening } from '../fixtures/activity'
import { json, maintainer, pr, renan, repo } from '../fixtures/public-activity'

const event = (type: string, payload: Record<string, unknown>, id = '600') => ({
  id, type, actor: renan, repo: { id: 42, name: 'example/project' },
  created_at: '2026-12-20T12:00:00Z', payload,
})
const routeClient = (routes: Record<string, unknown>, status: Record<string, number> = {}) =>
  new GitHubRest({ sleep: async () => {}, transport: async input => {
    const path = new URL(String(input)).pathname
    if (path in status) return new Response(null, { status: status[path] })
    return path in routes ? json(routes[path]) : new Response(null, { status: 404 })
  } })

it.each([
  ['PullRequestEvent', { action: 'labeled', number: 7, pull_request: { ...pr } }],
  ['IssuesEvent', { action: 'labeled', issue: { number: 8, title: 'Issue' } }],
  ['PullRequestReviewEvent', { action: 'edited', pull_request: { number: 7 }, review: { id: 22 } }],
  ['IssueCommentEvent', { action: 'edited', issue: { number: 8 }, comment: { id: 24 } }],
  ['CreateEvent', { ref_type: 'unknown', ref: 'x' }],
])('reports unsupported-action for %s with unsupported payload action', async (type, payload) => {
  const result = await normalizeEvent(routeClient({}), event(type, payload), 'rest-events')
  expect(result).toEqual({ events: [], gaps: ['unsupported-action'] })
})

it('reports unsupported-event for WatchEvent unstarted and normalizes repository ref create/delete', async () => {
  const client = routeClient({})
  expect(await normalizeEvent(client, event('WatchEvent', { action: 'unstarted' }), 'rest-events')).toEqual({
    events: [], gaps: ['unsupported-event'],
  })
  const created = await normalizeEvent(client, event('CreateEvent', { ref_type: 'repository' }), 'rest-events')
  const deleted = await normalizeEvent(client, event('DeleteEvent', { ref_type: 'repository' }, '601'), 'rest-events')
  expect(created.events[0]).toMatchObject({ type: 'ref_created', resource: { kind: 'repository' }, subject: 'example/project' })
  expect(created.events[0].resource).toEqual({ kind: 'repository' })
  expect(deleted.events[0]).toMatchObject({ type: 'ref_deleted', resource: { kind: 'repository' }, subject: 'example/project' })
})

it('rejects draft releases, uses tag fallbacks, tolerates failed optional detail, and sanitizes foreign links', async () => {
  const draftClient = routeClient({ '/repos/example/project/releases/25': { id: 25, draft: true, tag_name: 'v1' } })
  await expect(normalizeEvent(draftClient, event('ReleaseEvent', { action: 'published', release: { id: 25 } }), 'rest-events')).rejects.toThrow('Public resource')

  const tagClient = routeClient({
    '/repos/example/project/releases/25': { id: 25, tag_name: 'v1.2', html_url: 'https://evil.example/example/project/releases/v1.2' },
  })
  const tagged = await normalizeEvent(tagClient, event('ReleaseEvent', { action: 'published', release: { id: 25 } }), 'rest-events')
  expect(tagged.events[0]).toMatchObject({ type: 'release', subject: 'v1.2', resource: { id: 25, tag: 'v1.2' }, url: 'https://github.com/example/project' })

  const failClient = routeClient({}, { '/repos/example/project/releases/25': 503 })
  const fallback = await normalizeEvent(failClient, event('ReleaseEvent', { action: 'published', release: { id: 25 } }), 'rest-events')
  expect(fallback.gaps).toEqual(['optional-detail-unavailable'])
  expect(fallback.events[0]).toMatchObject({ subject: 'Release #25', url: 'https://github.com/example/project' })
})

it('rejects spoofed or mismatched detail records and uncorroborated gharchive actors', async () => {
  const issueIsPr = routeClient({ '/repos/example/project/issues/8': { number: 8, title: 'Actually PR', pull_request: {} } })
  await expect(normalizeEvent(issueIsPr, event('IssuesEvent', { action: 'opened', issue: { number: 8 } }), 'rest-events')).rejects.toThrow('Public resource')

  const issueWrongAuthor = routeClient({ '/repos/example/project/issues/8': { number: 8, title: 'Wrong', user: maintainer } })
  await expect(normalizeEvent(issueWrongAuthor, event('IssuesEvent', { action: 'opened', issue: { number: 8 } }), 'rest-events')).rejects.toThrow('Public resource')

  const prMismatch = routeClient({ '/repos/example/project/pulls/7': { ...pr, number: 999 } })
  await expect(normalizeEvent(prMismatch, event('PullRequestEvent', { action: 'opened', number: 7, pull_request: {} }), 'rest-events')).rejects.toThrow('Public resource')

  const commentWrongAuthor = routeClient({
    '/repos/example/project/issues/8': { number: 8, title: 'Issue' },
    '/repos/example/project/issues/comments/24': { id: 24, user: maintainer, html_url: 'https://github.com/example/project/issues/8#issuecomment-24' },
  })
  await expect(normalizeEvent(commentWrongAuthor, event('IssueCommentEvent', { action: 'created', issue: { number: 8 }, comment: { id: 24 } }), 'rest-events')).rejects.toThrow('Public resource')

  const badActorClient = routeClient({ '/users/renanfranca': { ...renan, created_at: '2014-01-01T00:00:00Z' } })
  const missingIdEvent = { ...event('WatchEvent', { action: 'started' }), actor: { login: 'renanfranca' } }
  await expect(normalizeEvent(badActorClient, missingIdEvent, 'gharchive')).rejects.toThrow('Public resource')
})

it('resolves normalizeSearch commits via detail, rejects invalid SHAs, and rejects spoofed issues', async () => {
  const sha = 'a'.repeat(40)
  const commitClient = routeClient({
    '/repos/example/project': repo,
    ['/repos/example/project/commits/' + sha]: {
      sha, author: renan, html_url: 'https://github.com/example/project/commit/' + sha,
      commit: { author: { date: '2026-12-20T09:00:00Z' }, message: 'First line\nSecond line' },
    },
  })
  const hit = { sha, repository: { id: 42, full_name: 'example/project' } }
  const normalizedCommit = await normalizeSearch(commitClient, hit, 'commit')
  expect(normalizedCommit).toMatchObject({ type: 'commit', subject: 'First line', resource: { sha } })

  await expect(normalizeSearch(commitClient, { sha: 'invalid', repository: { id: 42, full_name: 'example/project' } }, 'commit')).rejects.toThrow('Public resource')

  const mismatchClient = routeClient({
    ['/repos/example/project/commits/' + sha]: { sha: 'b'.repeat(40), author: renan, commit: { author: { date: '2026-12-20T09:00:00Z' }, message: 'Wrong' } },
  })
  await expect(normalizeSearch(mismatchClient, hit, 'commit')).rejects.toThrow('Public resource')

  const issueAsPrClient = routeClient({ '/repos/example/project/issues/8': { number: 8, user: renan, title: 'PR', pull_request: {} } })
  const issueHit = { number: 8, repository_url: 'https://api.github.com/repos/example/project', created_at: '2026-12-20T12:00:00Z' }
  await expect(normalizeSearch(issueAsPrClient, issueHit, 'issue_opened')).rejects.toThrow('Public resource')

  const issueMismatchClient = routeClient({ '/repos/example/project/issues/8': { number: 99, user: renan, title: 'Wrong' } })
  await expect(normalizeSearch(issueMismatchClient, issueHit, 'issue_opened')).rejects.toThrow('Public resource')
})

it('enforces safeSubject limits and reuses known or excluded normalizeSearch hits without detail requests', async () => {
  const client = routeClient({})
  const longTitle = '  ' + 'x'.repeat(1200) + '  '
  const baseHit = { number: 8, user: renan, created_at: '2026-12-20T12:00:00Z', repository_url: 'https://api.github.com/repos/example/project' }
  const truncated = await normalizeSearch(routeClient({ '/repos/example/project': repo }), { ...baseHit, title: longTitle }, 'issue_opened')
  expect(truncated?.subject).toBe('x'.repeat(1000))

  const blank = await normalizeSearch(routeClient({ '/repos/example/project': repo }), { ...baseHit, title: '   ' }, 'issue_opened')
  expect(blank?.subject).toBe('Issue #8')
  const oversized = await normalizeSearch(routeClient({ '/repos/example/project': repo }), { ...baseHit, title: 'a'.repeat(1000001) }, 'issue_opened')
  expect(oversized?.subject).toBe('Issue #8')

  expect(() => safeSubject('')).toThrow('Public resource')
  expect(() => safeSubject('a'.repeat(1000001))).toThrow('Public resource')

  const accepted = opening()
  const knownPrHit = { number: 7, user: renan, created_at: accepted.timestamp, repository_url: 'https://api.github.com/repos/example/project' }
  expect(await normalizeSearch(client, knownPrHit, 'pr_opened', { known: new KnownEvents([accepted]) })).toMatchObject({
    id: 'repo:example/project:pr_opened:7', subject: accepted.subject, sourceRefs: [{ source: 'rest-search', id: 'pr_opened:7' }],
  })
  expect(await normalizeSearch(client, knownPrHit, 'pr_opened', { known: new KnownEvents([], removalHashes(accepted)) })).toBeUndefined()
})
