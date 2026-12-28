import { expect, it } from 'vitest'

import type { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { KnownEvents, removalHashes } from '../../scripts/timeline/known-events'
import { normalizeEvent, normalizeSearch } from '../../scripts/timeline/normalize'
import type { NormalizedEvent } from '../../scripts/timeline/normalize'
import type { TimelineEvent } from '../../src/timeline/events'
import { json, maintainer } from '../fixtures/public-activity'
import { routedClient } from '../fixtures/routed-client'
import { scriptedGitHub } from '../fixtures/scripted-github'
import { commitHit, pagedJson, pushEvent } from '../fixtures/sync-harness'

const instant = '2026-12-19T12:00:00Z'
const before = '1'.repeat(40)
const head = '2'.repeat(40)
const otherSha = 'ab'.repeat(20)
const comparePath = `/repos/example/project/compare/${before}...${head}`
const commitPath = '/repos/example/project/commits/'
const push = pushEvent('500', instant)

const shaOf = (index: number): string => (index + 1).toString(16).padStart(40, '0')
const shasUpTo = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => shaOf(index))
const commitsUpTo = (count: number): unknown[] =>
  shasUpTo(count).map((sha) => commitHit(sha, instant))
const comparison = (commits: unknown[], total: unknown = commits.length): unknown => ({
  status: 'ahead',
  total_commits: total,
  commits,
})
const compared = (client: GitHubRest, known?: KnownEvents): Promise<NormalizedEvent> =>
  normalizeEvent(client, push, 'rest-events', { comparePush: true, known })
const comparedBody = (body: unknown, known?: KnownEvents): Promise<NormalizedEvent> =>
  compared(routedClient({ [comparePath]: body }).client, known)
const subjects = (result: NormalizedEvent): string[] =>
  result.events.map((event) => event.subject)

async function publishedCommit(sha: string): Promise<TimelineEvent> {
  const event = await normalizeSearch(
    routedClient().client,
    commitHit(sha, instant),
    'commit',
  )
  return event!
}

it('asks for one hundred commits per page without the token', async () => {
  const { client, calls } = scriptedGitHub([() => json(comparison([], 0))], {
    token: 'fixture-token',
  })

  const result = await compared(client)

  expect(calls.map((call) => call.url)).toEqual([
    `https://api.github.com${comparePath}?per_page=100`,
  ])
  expect(new Headers(calls[0].init?.headers).has('authorization')).toBe(false)
  expect(result.gaps).toEqual([])
})

it('ignores compared commits by someone else', async () => {
  const commits = [
    commitHit(otherSha, instant, { author: maintainer }),
    commitHit(head, instant),
  ]

  const result = await comparedBody(comparison(commits))

  expect(subjects(result)).toEqual(['refs/heads/main', 'Commit 2222222'])
  expect(result.gaps).toEqual([])
})

it('identifies a compared commit by its own hash', async () => {
  const result = await comparedBody(comparison([commitHit(head, instant)]))

  expect(result.events[1]).toMatchObject({
    id: 'repo:42:commit:' + head,
    sourceRefs: [{ source: 'rest-events', id: 'commit:' + head }],
  })
})

it('omits a removed commit from a comparison', async () => {
  const known = new KnownEvents([], removalHashes(await publishedCommit(head)))

  const result = await comparedBody(comparison([commitHit(head, instant)]), known)

  expect(subjects(result)).toEqual(['refs/heads/main'])
  expect(result.gaps).toEqual([])
})

it('keeps the published text of a commit seen again in a comparison', async () => {
  const known = new KnownEvents([await publishedCommit(head)])
  const rewritten = commitHit(head, instant, {
    commit: { author: { date: instant }, message: 'Rewritten' },
  })

  const result = await comparedBody(comparison([rewritten]), known)

  expect(subjects(result)).toEqual(['refs/heads/main', 'Commit 2222222'])
})

it('names a commit without a readable message by its hash', async () => {
  const silent = commitHit(head, instant, {
    commit: { author: { date: instant }, message: null },
  })

  const result = await comparedBody(comparison([silent]))

  expect(subjects(result)).toEqual(['refs/heads/main', 'Commit ' + head])
})

it.each([['x' + otherSha], ['x'.repeat(40)], ['c'.repeat(64) + 'x']])(
  'reports the malformed compared hash %s',
  async (sha) => {
    const result = await comparedBody(
      comparison([commitHit(head, instant), commitHit(sha, instant)]),
    )

    expect(result.gaps).toEqual([
      'push-compare-invalid-commit',
      'unverified-commit-comparison',
    ])
  },
)

it('reports a compared commit that cannot be read', async () => {
  const unreadable = commitHit(head, instant, { commit: null })

  const result = await comparedBody(comparison([unreadable]))

  expect(result.gaps).toEqual(['push-compare-invalid-commit'])
})

it.each([['1'], [1.5], [-1], [null]])(
  'does not trust a comparison that counts %s commits',
  async (total) => {
    const result = await comparedBody(comparison([commitHit(head, instant)], total))

    expect(subjects(result)).toEqual(['refs/heads/main'])
    expect(result.gaps).toEqual(['unverified-commit-comparison'])
  },
)

it.each([
  [300, 300, 'unverified-commit-comparison'],
  [301, 299, 'unverified-commit-comparison'],
  [301, 300, 'push-compare-capacity-limit'],
])('with %i commits expected and %i received reports %s', async (total, seen, gap) => {
  const result = await comparedBody(comparison(commitsUpTo(seen), total))

  expect(result.gaps).toEqual([gap])
})

it('reports a comparison whose remaining pages were not read', async () => {
  const next = `https://api.github.com${comparePath}?per_page=100&page=2`
  const { client, calls } = scriptedGitHub([
    () => pagedJson(comparison([commitHit(head, instant)]), next),
    () => pagedJson(comparison([], 1), next),
    () => pagedJson(comparison([], 1), next),
    () => pagedJson(comparison([], 1)),
  ])

  const result = await compared(client)

  expect(calls).toHaveLength(3)
  expect(result.gaps).toEqual(['unverified-commit-comparison'])
})

it.each([
  ['its author', { author: undefined }],
  ['the number of its author', { author: { login: 'renanfranca' } }],
  ['its record', { commit: undefined }],
])('completes an inline commit that lacks %s from the detail', async (_, missing) => {
  const { client, paths } = routedClient({
    [commitPath + otherSha]: commitHit(otherSha, instant),
  })
  const inline = commitHit(otherSha, instant, missing)

  const result = await normalizeEvent(
    client,
    pushEvent('500', instant, { commits: [inline] }),
    'rest-events',
  )

  expect(subjects(result)).toEqual(['refs/heads/main', 'Commit abababa'])
  expect(result.gaps).toEqual([])
  expect(paths).toEqual([commitPath + otherSha])
})

it('omits a removed inline commit without asking for it', async () => {
  const known = new KnownEvents([], removalHashes(await publishedCommit(otherSha)))
  const { client, paths } = routedClient()

  const result = await normalizeEvent(
    client,
    pushEvent('500', instant, { commits: [{ sha: otherSha }] }),
    'rest-events',
    { known },
  )

  expect(subjects(result)).toEqual(['refs/heads/main'])
  expect(paths).toEqual([])
})

it('records the source of an inline commit that is already published', async () => {
  const known = new KnownEvents([await publishedCommit(otherSha)])
  const { client, paths } = routedClient()

  const result = await normalizeEvent(
    client,
    pushEvent('500', instant, { commits: [{ sha: otherSha.toUpperCase() }] }),
    'gharchive',
    { known },
  )

  expect(result.events[1].sourceRefs).toEqual([
    { source: 'gharchive', id: 'commit:' + otherSha.toUpperCase() },
    { source: 'rest-search', id: 'commit:' + otherSha },
  ])
  expect(paths).toEqual([])
})

it.each([['x' + otherSha], ['c'.repeat(64) + 'x']])(
  'never asks GitHub for the malformed hash %s',
  async (sha) => {
    const { client, paths } = routedClient()

    const result = await normalizeEvent(
      client,
      pushEvent('500', instant, { commits: [{ sha }] }),
      'rest-events',
    )

    expect(subjects(result)).toEqual(['refs/heads/main'])
    expect(paths).toEqual([])
  },
)
