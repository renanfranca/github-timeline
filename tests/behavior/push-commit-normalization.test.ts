import { expect, it } from 'vitest'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { KnownEvents, removalHashes } from '../../scripts/timeline/known-events'
import { normalizeEvent } from '../../scripts/timeline/normalize'
import { json, renan, repo } from '../fixtures/public-activity'

const sha = (digit: string) => digit.repeat(40)
const hexSha = (index: number) => index.toString(16).padStart(40, '0')
const pushEvent = (payload: Record<string, unknown>, id = '500') => ({
  id, type: 'PushEvent', actor: renan, repo: { id: 42, name: 'example/project' },
  created_at: '2026-12-20T10:00:00Z', payload: { ref: 'refs/heads/main', ...payload },
})
const commitRecord = (hash: string, message = 'Commit ' + hash.slice(0, 6)) => ({
  sha: hash, author: renan, html_url: 'https://github.com/example/project/commit/' + hash,
  commit: { author: { date: '2026-12-20T09:00:00Z' }, message },
})

it.each([
  ['missing before', { head: sha('b') }],
  ['all-zero before', { before: sha('0'), head: sha('b') }],
  ['all-zero head', { before: sha('a'), head: sha('0') }],
  ['identical before and head', { before: sha('a'), head: sha('a') }],
])('reports push-compare-unavailable without calling /compare/ for %s', async (_, payload) => {
  const calls: string[] = []
  const client = new GitHubRest({ transport: async input => {
    calls.push(new URL(String(input)).pathname)
    return new Response(null, { status: 404 })
  } })

  const result = await normalizeEvent(client, pushEvent(payload), 'rest-events', { comparePush: true })

  expect(result.events.map(event => event.type)).toEqual(['push'])
  expect(result.gaps).toEqual(['push-compare-unavailable'])
  expect(calls).toEqual([])
})

it('reports push-compare-unavailable when /compare/ responds 404', async () => {
  const client = new GitHubRest({ sleep: async () => {}, transport: async () => new Response(null, { status: 404 }) })

  const result = await normalizeEvent(client, pushEvent({ before: sha('a'), head: sha('b') }), 'rest-events', { comparePush: true })

  expect(result.events.map(event => event.type)).toEqual(['push'])
  expect(result.gaps).toEqual(['push-compare-unavailable'])
})

it('records diverged, invalid, duplicate, and unattributed comparison commits', async () => {
  const before = sha('a')
  const head = sha('b')
  const client = new GitHubRest({ transport: async input => {
    const path = new URL(String(input)).pathname
    if (path.includes('/compare/')) return json({
      status: 'diverged', total_commits: 4, commits: [
        commitRecord(head, 'Head work'),
        commitRecord(head, 'Duplicate head'),
        { sha: sha('c'), commit: { author: { date: '2026-12-20T09:00:00Z' }, message: 'No author' } },
        { sha: 'bad-sha', author: renan },
      ],
    })
    return new Response(null, { status: 404 })
  } })

  const result = await normalizeEvent(client, pushEvent({ before, head }), 'rest-events', { comparePush: true })

  expect(result.events.map(event => [event.type, event.subject])).toEqual([
    ['push', 'refs/heads/main'], ['commit', 'Head work'],
  ])
  expect(result.gaps).toEqual(expect.arrayContaining([
    'push-compare-diverged', 'push-compare-invalid-commit', 'push-compare-unattributed', 'unverified-commit-comparison',
  ]))
})

it('stops at 300 compared commits with capacity-limit instead of unverified-commit-comparison', async () => {
  const before = hexSha(1)
  const head = hexSha(100)
  const calls: string[] = []
  const client = new GitHubRest({ transport: async input => {
    const url = new URL(String(input))
    calls.push(url.searchParams.get('page') ?? '1')
    const page = Number(url.searchParams.get('page') ?? '1')
    const commits = Array.from({ length: 100 }, (_, index) => commitRecord(hexSha((page - 1) * 100 + index + 10)))
    const headers = new Headers()
    if (page <= 3) headers.set('link', `<https://api.github.com/repos/example/project/compare/${before}...${head}?per_page=100&page=${page + 1}>; rel="next"`)
    return new Response(JSON.stringify({ status: 'ahead', total_commits: 350, commits }), { headers })
  } })

  const result = await normalizeEvent(client, pushEvent({ before, head }), 'rest-events', { comparePush: true })

  expect(calls).toEqual(['1', '2', '3'])
  expect(result.gaps).toContain('push-compare-capacity-limit')
  expect(result.gaps).not.toContain('unverified-commit-comparison')
  expect(result.events.filter(event => event.type === 'commit')).toHaveLength(300)
})

it('reports unverified-commit-comparison when seen count mismatches or head is absent', async () => {
  const before = sha('a')
  const head = sha('b')
  const mismatched = new GitHubRest({ transport: async () => json({ status: 'ahead', total_commits: 2, commits: [commitRecord(head)] }) })
  const missingHead = new GitHubRest({ transport: async () => json({ status: 'ahead', total_commits: 1, commits: [commitRecord(sha('c'))] }) })

  const rMismatch = await normalizeEvent(mismatched, pushEvent({ before, head }), 'rest-events', { comparePush: true })
  const rMissing = await normalizeEvent(missingHead, pushEvent({ before, head }), 'rest-events', { comparePush: true })

  expect(rMismatch.gaps).toContain('unverified-commit-comparison')
  expect(rMissing.gaps).toContain('unverified-commit-comparison')
})

it('handles inline push commit failures and still emits valid children when the push itself is excluded', async () => {
  const validSha = sha('1')
  const missingSha = sha('2')
  const wrongSha = sha('3')
  const failedSha = sha('4')
  const client = new GitHubRest({ sleep: async () => {}, transport: async input => {
    const path = new URL(String(input)).pathname
    if (path === '/repos/example/project') return json(repo)
    if (path === '/repos/example/project/commits/' + validSha) return json(commitRecord(validSha, 'Kept commit'))
    if (path === '/repos/example/project/commits/' + missingSha) return new Response(null, { status: 404 })
    if (path === '/repos/example/project/commits/' + wrongSha) return json(commitRecord(sha('9'), 'Mismatch'))
    if (path === '/repos/example/project/commits/' + failedSha) return new Response(null, { status: 503 })
    return new Response(null, { status: 404 })
  } })
  const rawPush = pushEvent({
    before: undefined, head: undefined,
    commits: [{ sha: validSha }, { sha: missingSha }, { sha: wrongSha }, { sha: failedSha }],
  })

  const baseline = await normalizeEvent(client, rawPush, 'rest-events')
  expect(baseline.events.map(event => [event.type, event.subject])).toEqual([
    ['push', 'refs/heads/main'], ['commit', 'Kept commit'],
  ])
  expect(baseline.gaps).toEqual(['commit-detail-unavailable'])

  const pushOnly = baseline.events.find(event => event.type === 'push')!
  const known = new KnownEvents([], removalHashes(pushOnly))
  const suppressed = await normalizeEvent(client, rawPush, 'rest-events', { known })
  expect(suppressed.events.map(event => [event.type, event.subject])).toEqual([['commit', 'Kept commit']])
  expect(suppressed.gaps).toEqual(['commit-detail-unavailable'])
})
