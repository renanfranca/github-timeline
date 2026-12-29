import { expect, it } from 'vitest'

import { backfillContext } from '../../scripts/timeline/context'
import type { TimelineEvent } from '../../src/timeline/events'
import { action } from '../fixtures/context-activity'
import { fakeClient, publicRepo, type Call } from '../fixtures/context-github-fakes'
import { capture, contextStores, details, renan } from '../fixtures/context-store'
import { publishedDetails } from '../fixtures/published-details'

const temporaryStore = contextStores()
const now = Date.parse('2026-12-21T12:00:00Z')
const longPath = 'src/' + 'a'.repeat(1020)
const written = (id: number, body: string, place = {}) => ({
  id,
  user: renan,
  body,
  ...place,
})
const responses = {
  '/repos/example/project': publicRepo(42, 'example/project'),
  '/repos/example/project/pulls/7/reviews/701': written(701, 'Looks good'),
  '/repos/example/project/pulls/9': { number: 9, user: renan, body: null },
  '/repos/example/project/pulls/comments/601': written(601, 'Line note', {
    path: longPath,
    line: 24,
    original_line: 12,
  }),
  '/repos/example/project/pulls/comments/602': written(602, 'Fallback note', {
    path: '   ',
    line: 0,
    original_line: 18,
  }),
  '/repos/example/project/releases/801': {
    id: 801,
    author: renan,
    body: 'Release notes',
  },
}
const events = [
  action('review', { number: 7, id: 701, outcome: 'APPROVED' }),
  action('review_comment', { number: 7, id: 601 }),
  action('review_comment', { number: 7, id: 602 }),
  action('release', { id: 801, tag: 'v1' }),
  action('pr_opened', { number: 9 }),
]

async function backfilled() {
  const { store, target } = temporaryStore(() => new Date(now).toISOString())
  store.update({ events })
  const run = async () => {
    const calls: Call[] = []
    const client = fakeClient(responses, calls)
    const { exitCode, summary } = await backfillContext(store, client, undefined, now)
    return { exitCode, summary, paths: calls.map(({ path }) => path) }
  }
  return { store, target, run, first: await run() }
}

it('asks once for each text, even when the answer has none', async () => {
  const { run, first } = await backfilled()

  const second = await run()

  expect(first.paths).toEqual(Object.keys(responses))
  expect(first.summary).toMatchObject({
    captured: 5,
    unavailable: 0,
    notAuthored: 0,
    pending: 0,
  })
  expect(second.paths).toEqual([])
  expect([first.exitCode, second.exitCode]).toEqual([0, 0])
})

it('publishes reviews, releases and the place of each review comment', async () => {
  const { store, target } = await backfilled()

  store.prepare(target)

  const published = Object.fromEntries(
    details(target).map(({ id, capturedAt: _, ...detail }) => [id, detail]),
  )
  const [review, withLine, fallback, release] = events
  expect(published).toEqual({
    [review.id]: { kind: 'review', text: 'Looks good' },
    [withLine.id]: {
      kind: 'review_comment',
      text: 'Line note',
      path: longPath.slice(0, 1000),
      line: 24,
    },
    [fallback.id]: { kind: 'review_comment', text: 'Fallback note', line: 18 },
    [release.id]: { kind: 'release', text: 'Release notes' },
  })
})

const textsOf = (event: TimelineEvent, records: Record<string, unknown>[]) =>
  publishedDetails(
    [event],
    records.map((record, index) =>
      capture([event], record, { source: 'rest-events', identity: String(index) }),
    ),
  ).map(({ id, kind, text }) => ({ id, kind, text }))

it('reads a payload stored as text and ignores a broken one', () => {
  const issue = action('issue_opened', { number: 3 })
  const described = { issue: { number: 3, user: renan, body: 'From string payload' } }

  expect(
    textsOf(issue, [
      { id: '1', payload: '{broken' },
      { id: '2', payload: JSON.stringify(described) },
    ]),
  ).toEqual([{ id: issue.id, kind: 'issue', text: 'From string payload' }])
})

it('reads the message of a commit in a comparison', () => {
  const sha = 'c'.repeat(40)
  const commit = action('commit', { sha })
  const comparison = { commits: [{ sha, commit: { message: 'From compare array' } }] }

  expect(textsOf(commit, [comparison])).toEqual([
    { id: commit.id, kind: 'commit', text: 'From compare array' },
  ])
})
