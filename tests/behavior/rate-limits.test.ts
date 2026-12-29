import { temporaryRoots } from '../fixtures/temporary-roots'
import { expect, it } from 'vitest'
import { synchronize } from '../../scripts/timeline/synchronize'
import { GitHubError } from '../../scripts/timeline/adapters/github-rest'
import { collectorStateSchema } from '../../scripts/timeline/collector-state'
import { githubClient, reply } from '../fixtures/github-routes'
import { json, pr, repo } from '../fixtures/public-activity'
import { scriptedGitHub } from '../fixtures/scripted-github'
import {
  day,
  mergedPrHit,
  searchBody,
  syncRouteClient,
  syncStore,
} from '../fixtures/sync-harness'

const temporaryRoot = temporaryRoots('timeline-rate-limits-')

it('respects a long GitHub Retry-After without additional HTTP calls', async () => {
  const { client, calls } = githubClient(
    { '*': reply(429, { 'retry-after': '120' }) },
    { now: () => 1000 },
  )
  await expect(client.request('/search/issues')).rejects.toThrow('HTTP 429')
  await expect(client.request('/search/commits')).rejects.toThrow('HTTP 429')
  expect(calls).toHaveLength(1)
})

it('backs off secondary 403 responses without exhausting transport', async () => {
  let now = 1000
  const secondary = { message: 'You have exceeded a secondary rate limit.' }
  const { client, calls } = scriptedGitHub(
    [() => reply(403, { 'x-ratelimit-remaining': '40' }, secondary), () => json([])],
    { now: () => now },
  )
  await expect(client.request('/search/issues')).rejects.toThrow('HTTP 403')
  expect(client.retryAt).toBe(61000)
  await expect(client.request('/search/commits')).rejects.toThrow('HTTP 429')
  expect(calls).toHaveLength(1)
  now = 61000
  await client.request('/search/commits')
  expect(calls).toHaveLength(2)
})

it('does not wait after an access denial', async () => {
  const { client: denied } = githubClient({
    '*': reply(403, {}, { message: 'Resource not accessible' }),
  })

  await expect(denied.request('/search/issues')).rejects.toThrow('HTTP 403')
  expect(denied.retryAt).toBe(0)
})

it('returns the anonymous rate limit deadline when a merged PR detail cannot be verified', async () => {
  const store = syncStore(temporaryRoot())
  const now = Date.parse('2026-12-20T12:00:00Z')
  const reset = now / 1000 + 3600
  const exhausted = { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }
  const hit = { ...mergedPrHit(pr.merged_at), title: pr.title }
  const { client } = syncRouteClient(
    {
      '/repos/example/project/pulls/7 anonymous': reply(403, exhausted),
      '/search/issues merged:': searchBody([hit]),
    },
    { token: 'test-token', now: () => now },
  )

  const result = await synchronize(store, client, day('2026-11-30'), { now })

  expect(result.failed).toBe(true)
  expect(result.state.publicRetryAt).toBe(reset * 1000)
  expect(result.snapshot.manifest.collector.settled['rest-search']).toBeUndefined()
})

it('honors a saved anonymous deadline without anonymous requests while authenticated requests continue', async () => {
  let now = Date.parse('2026-12-20T12:00:00Z')
  const { client, calls } = githubClient(
    { '*': repo },
    { token: 'test-token', publicRetryAt: now + 60000, now: () => now },
  )
  const seen = () => calls.map(({ path, authenticated }) => ({ path, authenticated }))

  const anonymous = await client
    .request('/repos/example/project', true)
    .catch((error) => error)
  await client.request('/users/renanfranca')

  expect(anonymous).toBeInstanceOf(GitHubError)
  expect(anonymous.retryAt).toBe(now + 60000)
  expect(seen()).toEqual([{ path: '/users/renanfranca', authenticated: true }])

  now += 60001
  await client.request('/repos/example/project', true)

  expect(seen()).toEqual([
    { path: '/users/renanfranca', authenticated: true },
    { path: '/repos/example/project', authenticated: false },
  ])
})

it('validates publicRetryAt in collector state schema', () => {
  expect(
    collectorStateSchema.safeParse({ retryAt: 12345, publicRetryAt: 67890 }),
  ).toEqual({
    success: true,
    data: { retryAt: 12345, publicRetryAt: 67890 },
  })
  expect(
    collectorStateSchema.safeParse({ retryAt: 12345, publicRetryAt: -1 }).success,
  ).toBe(false)
})
