import { createHash } from 'node:crypto'

import { expect, it } from 'vitest'

import { KnownEvents, removalHashes } from '../../scripts/timeline/known-events'
import { normalizeSearch } from '../../scripts/timeline/normalize'
import { acquireEvents, acquireSearch } from '../../scripts/timeline/synchronize'
import { json, renan, repo } from '../fixtures/public-activity'
import { routedClient } from '../fixtures/routed-client'
import {
  commitHit,
  day,
  pagedJson,
  pushEvent,
  searchBody,
  syncRouteClient,
  watchEvent,
} from '../fixtures/sync-harness'

const date = '2026-12-19'
const instant = '2026-12-19T12:00:00Z'
const now = Date.parse('2026-12-20T12:00:00Z')
const firstSha = 'ab'.repeat(20)
const secondSha = 'cd'.repeat(20)
const commitPath = '/repos/example/project/commits/'
const comparePath = `/repos/example/project/compare/${'1'.repeat(40)}...${'2'.repeat(40)}`

const feedClient = (records: unknown[], routes: Record<string, unknown> = {}) =>
  syncRouteClient(
    (url) => {
      if (url.pathname.endsWith('/events/public')) return json(records)
      return url.pathname in routes ? json(routes[url.pathname]) : undefined
    },
    { now: () => now },
  ).client

it('links each commit detail only to the commit it describes', async () => {
  const push = pushEvent('500', instant, {
    commits: [{ sha: firstSha.toUpperCase() }, { sha: secondSha }],
  })
  const client = feedClient([push], {
    [commitPath + firstSha.toUpperCase()]: commitHit(firstSha, instant),
    [commitPath + secondSha]: commitHit(secondSha, instant),
  })

  const { captures } = await acquireEvents(client, day(date), undefined, now)

  const details = captures.filter((capture) => capture.kind === 'detail')
  expect(
    details.map((capture) => [capture.identity, capture.events.map((event) => event.id)]),
  ).toEqual([
    [commitPath + firstSha.toUpperCase(), ['repo:42:commit:' + firstSha]],
    [commitPath + secondSha, ['repo:42:commit:' + secondSha]],
  ])
})

it('links any other detail to every event of its record', async () => {
  const issue = {
    id: '600',
    type: 'IssuesEvent',
    actor: renan,
    repo: { id: 42, name: 'example/project' },
    created_at: instant,
    payload: { action: 'opened', issue: { number: 8 } },
  }
  const client = feedClient([issue], {
    '/repos/example/project/issues/8': { number: 8, user: renan, title: 'Opened issue' },
  })

  const { captures } = await acquireEvents(client, day(date), undefined, now)

  expect(
    captures.map((capture) => [
      capture.kind,
      capture.identity,
      capture.events.map((event) => event.id),
    ]),
  ).toEqual([
    ['original', '600', ['repo:42:issue_opened:8']],
    ['detail', '/repos/example/project/issues/8', ['repo:42:issue_opened:8']],
  ])
})

it.each([
  ['2', '?page=2'],
  ['12', '?page=12'],
  ['x2', '?page=unknown'],
  ['2x', '?page=unknown'],
])('identifies comparison pages 1 and %s without their address', async (page, suffix) => {
  const next = `https://api.github.com${comparePath}?per_page=100&page=${page}`
  const { client } = syncRouteClient(
    (url, call) => {
      if (url.pathname.endsWith('/events/public'))
        return json([pushEvent('500', instant)])
      if (url.pathname !== comparePath) return undefined
      const body = { status: 'ahead', total_commits: 0, commits: [] }
      return pagedJson(body, call.page === '1' ? next : undefined)
    },
    { now: () => now },
  )

  const { captures } = await acquireEvents(client, day(date), undefined, now)

  const comparisons = captures.filter((capture) => capture.kind === 'comparison')
  expect(comparisons.map((capture) => capture.identity)).toEqual([
    comparePath + '?page=1',
    comparePath + suffix,
  ])
})

it('stores a long identity as its digest and an acceptable one as it is', async () => {
  const longest = '7'.repeat(2048)
  const tooLong = '7'.repeat(2049)
  const client = feedClient([watchEvent(longest, instant), watchEvent(tooLong, instant)])

  const { captures } = await acquireEvents(client, day(date), undefined, now)

  expect(captures.map((capture) => capture.identity)).toEqual([
    longest,
    'sha256:' + createHash('sha256').update(tooLong).digest('hex'),
  ])
})

it('marks only the record of a removed action as suppressed', async () => {
  const removed = commitHit(firstSha, instant)
  const kept = commitHit(secondSha, instant)
  const commit = await normalizeSearch(routedClient().client, removed, 'commit')
  const known = new KnownEvents([], removalHashes(commit!))
  const { client } = syncRouteClient((url) =>
    url.pathname === '/search/commits' ? json(searchBody([removed, kept])) : undefined,
  )

  const { captures } = await acquireSearch(client, day(date), known)

  expect(captures.map((capture) => capture.suppressed)).toEqual([true, undefined])
})

it('orders the limitations recorded with an event', async () => {
  const commits = [{ sha: firstSha }, { sha: 'invalid', author: renan }]
  const comparison = { status: 'ahead', total_commits: 1, commits }
  const client = feedClient([pushEvent('500', instant)], { [comparePath]: comparison })

  const { captures } = await acquireEvents(client, day(date), undefined, now)

  expect(captures[0].gaps).toEqual([
    'push-compare-invalid-commit',
    'push-compare-unattributed',
    'unverified-commit-comparison',
  ])
})

it('records no limitation for a commit that needed no detail', async () => {
  const { client } = syncRouteClient((url) =>
    url.pathname === '/search/commits'
      ? json(searchBody([commitHit(firstSha, instant)]))
      : undefined,
  )

  const { captures, coverage } = await acquireSearch(client, day(date))

  expect(captures.map((capture) => capture.gaps)).toEqual([undefined])
  expect(coverage.map((record) => record.reasons)).toEqual([
    ['search-index-and-default-branch-limits'],
  ])
})

it('refuses a complementary record that declares itself private', async () => {
  const { client } = routedClient({
    [commitPath + firstSha]: { ...commitHit(firstSha, instant), private: true },
  })

  await expect(
    normalizeSearch(client, { sha: firstSha, repository: repo }, 'commit'),
  ).rejects.toThrow('Complement is not public')
})
