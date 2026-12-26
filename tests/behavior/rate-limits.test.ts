import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { GitHubError, GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { collectorStateSchema } from '../../scripts/timeline/collector-state'
import { parsePeriod } from '../../src/timeline/calendar'
import { renan, profile, repo, pr, json } from '../fixtures/public-activity'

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
      if (url.pathname === '/users/renanfranca') return json(profile)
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

it('validates publicRetryAt in collector state schema', () => {
  expect(collectorStateSchema.safeParse({ retryAt: 12345, publicRetryAt: 67890 })).toEqual({
    success: true,
    data: { retryAt: 12345, publicRetryAt: 67890 },
  })
  expect(collectorStateSchema.safeParse({ retryAt: 12345, publicRetryAt: -1 }).success).toBe(false)
})
