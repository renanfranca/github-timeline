import { expect, it } from 'vitest'
import { z } from 'zod'

import { normalizeEvent } from '../../scripts/timeline/normalize'
import type { NormalizedEvent } from '../../scripts/timeline/normalize'
import {
  actedAt,
  completeRecords,
  feedRecord,
  publishedTypes,
  recordedAt,
  type FeedRecord,
} from '../fixtures/feed-records'
import { maintainer, renan } from '../fixtures/public-activity'
import { routedClient } from '../fixtures/routed-client'

const root = '/repos/example/project'
const address = 'https://github.com/example/project'
const refused = 'Public resource unavailable or ineligible'

async function normalizedWith(
  record: unknown,
  routes: Record<string, unknown> = {},
  source: 'rest-events' | 'gharchive' = 'rest-events',
): Promise<NormalizedEvent & { paths: string[] }> {
  const { client, paths } = routedClient(routes)
  return { ...(await normalizeEvent(client, record, source)), paths }
}
const pullRecord = (action: string, pull: unknown, number?: number): FeedRecord =>
  feedRecord('PullRequestEvent', { action, number, pull_request: pull })

const expected = {
  pr_opened: [{ number: 7 }, 'Pull title', actedAt],
  pr_merged: [{ number: 7 }, 'Pull title', actedAt],
  pr_closed: [{ number: 7 }, 'Pull title', recordedAt],
  pr_reopened: [{ number: 7 }, 'Pull title', recordedAt],
  issue_opened: [{ number: 8 }, 'Issue title', actedAt],
  issue_closed: [{ number: 8 }, 'Issue title', recordedAt],
  issue_reopened: [{ number: 8 }, 'Issue title', recordedAt],
  review: [{ number: 7, id: 22, outcome: 'APPROVED' }, 'Pull title', actedAt],
  review_comment: [{ number: 7, id: 23 }, 'Pull title', actedAt],
  issue_comment: [{ number: 8, id: 24 }, 'Issue title', actedAt],
  release: [{ id: 25, tag: 'v1' }, 'Version 1', recordedAt],
  ref_created: [{ kind: 'branch', ref: 'main' }, 'main', recordedAt],
  ref_deleted: [{ kind: 'tag', ref: 'old' }, 'old', recordedAt],
  fork: [{ fork: { id: 43, name: 'example/fork' } }, 'example/fork', recordedAt],
  star: [{}, 'example/project', recordedAt],
  push: [
    { ref: 'refs/heads/main', before: '1'.repeat(40), head: '2'.repeat(40) },
    'refs/heads/main',
    recordedAt,
  ],
}

it.each(publishedTypes)('publishes a complete %s without any request', async (type) => {
  const { events, gaps, paths } = await normalizedWith(completeRecords[type])

  const { resource, subject, timestamp } = events[0]
  expect([events[0].type, events.length]).toEqual([type, 1])
  expect([resource, subject, timestamp]).toEqual(expected[type])
  expect([gaps, paths]).toEqual([[], []])
})

it.each([
  ['PullRequestEvent', { action: 'opened', number: 7 }, 'PR #7', ['/pulls/7']],
  ['IssuesEvent', { action: 'closed', issue: { number: 8 } }, 'Issue #8', ['/issues/8']],
  [
    'PullRequestReviewEvent',
    { action: 'submitted', pull_request: { number: 7 }, review: { id: 22 } },
    'PR #7',
    ['/pulls/7', '/pulls/7/reviews/22'],
  ],
  [
    'PullRequestReviewCommentEvent',
    { action: 'created', pull_request: { number: 7 }, comment: { id: 23 } },
    'PR #7',
    ['/pulls/7', '/pulls/comments/23'],
  ],
  [
    'IssueCommentEvent',
    { action: 'created', issue: { number: 8 }, comment: { id: 24 } },
    'Issue #8',
    ['/issues/8', '/issues/comments/24'],
  ],
  ['ReleaseEvent', { release: { id: 25 } }, 'Release #25', ['/releases/25']],
])(
  'publishes a %s whose details are unavailable',
  async (type, payload, subject, asked) => {
    const { events, gaps, paths } = await normalizedWith(feedRecord(type, payload))

    expect(paths).toEqual(asked.map((path) => root + path))
    expect(gaps).toEqual(asked.map(() => 'optional-detail-unavailable'))
    expect(events[0]).toMatchObject({ subject, timestamp: recordedAt, url: address })
  },
)

it.each([
  ['the time of the event', recordedAt, 'pr_merged'],
  ['no time', null, 'pr_closed'],
])('reads a closed pull request merged at %s as %s', async (_, mergedAt, type) => {
  const detail = { number: 7, title: 'Detail', user: maintainer, merged_at: mergedAt }

  const { events } = await normalizedWith(
    pullRecord('closed', { title: 'Pull title', user: renan }, 7),
    { [root + '/pulls/7']: detail },
  )

  expect(events[0]).toMatchObject({ type, author: renan, subject: 'Pull title' })
})

it('does not guess how a pull request was closed', async () => {
  const detail = { number: 7, title: 'Detail', merged_at: actedAt }

  const { events, gaps } = await normalizedWith(
    pullRecord('closed', { title: 'Pull title', user: renan }, 7),
    { [root + '/pulls/7']: detail },
  )

  expect([events, gaps]).toEqual([[], ['unverified-pr-transition']])
})

it('dates a merge without a time by its record', async () => {
  const { events } = await normalizedWith(
    pullRecord('closed', { title: 'Pull title', user: renan, merged: true }, 7),
  )

  expect(events[0]).toMatchObject({ type: 'pr_merged', timestamp: recordedAt })
})

it('leaves the author out when a closed pull request does not name one', async () => {
  const pull = { title: 'Pull title', merged: false }

  const { events, paths } = await normalizedWith(pullRecord('closed', pull, 7))

  expect(events[0].author).toBeUndefined()
  expect(paths).toEqual([root + '/pulls/7'])
})

it('credits an opening without an author to its actor', async () => {
  const { events, paths } = await normalizedWith(
    pullRecord('opened', { title: 'Pull title' }, 7),
  )

  expect(events[0]).toMatchObject({ type: 'pr_opened', author: renan })
  expect(paths).toEqual([])
})

it('publishes the closing of a pull request by someone else', async () => {
  const pull = { number: 7, title: 'Pull title', user: maintainer, merged: false }

  const { events } = await normalizedWith(pullRecord('closed', pull))

  expect(events[0]).toMatchObject({ type: 'pr_closed', actor: renan, author: maintainer })
})

it('publishes the closing of an issue by someone else', async () => {
  const issue = { number: 8, title: 'Issue title', user: maintainer }

  const { events } = await normalizedWith(
    feedRecord('IssuesEvent', { action: 'closed', issue }),
  )

  expect(events[0]).toMatchObject({ type: 'issue_closed', actor: renan })
})

it.each([
  ['a pull request opened', pullRecord('opened', { title: 'T', user: maintainer }, 7)],
  [
    'a pull request renumbered',
    pullRecord('closed', { number: 9, title: 'T', user: renan, merged: false }, 7),
  ],
  [
    'an issue opened',
    feedRecord('IssuesEvent', {
      action: 'opened',
      issue: { number: 8, title: 'T', user: maintainer },
    }),
  ],
  [
    'a comment written',
    feedRecord('IssueCommentEvent', {
      action: 'created',
      issue: { number: 8, title: 'T' },
      comment: { id: 24, user: maintainer, html_url: address + '/issues/8' },
    }),
  ],
])('refuses %s by someone else', async (_, record) => {
  await expect(normalizedWith(record)).rejects.toThrow(refused)
})

it.each([
  [{ id: 25, name: 'Version 1' }, 'Version 1'],
  [{ id: 25, tag_name: 'v1' }, 'v1'],
])('names the release %o without a request', async (release, subject) => {
  const { events, paths } = await normalizedWith(feedRecord('ReleaseEvent', { release }))

  expect(events[0].subject).toBe(subject)
  expect(paths).toEqual([])
})

it.each([
  ['an archived actor of another name', { login: 'someone' }, 'gharchive' as const],
  ['an archived actor without a name', { login: 7 }, 'gharchive' as const],
  ['an unnumbered actor of the feed', { login: 'renanfranca' }, 'rest-events' as const],
])('refuses %s without looking it up', async (_, actor, source) => {
  const { client, paths } = routedClient()
  const record = { ...completeRecords.star, actor }

  await expect(normalizeEvent(client, record, source)).rejects.toThrow(z.ZodError)

  expect(paths).toEqual([])
})

it.each(['Unknown', 'constructor', undefined])(
  'reports the event type %s',
  async (type) => {
    const { events, gaps } = await normalizedWith({ ...completeRecords.star, type })

    expect([events, gaps]).toEqual([[], ['unsupported-event']])
  },
)

it('gives no outcome to a comment', async () => {
  const { payload } = completeRecords.issue_comment
  const comment = { ...(payload.comment as object), state: 'APPROVED' }

  const { events } = await normalizedWith(
    feedRecord('IssueCommentEvent', { ...payload, comment }),
  )

  expect(events[0].resource).toEqual({ number: 8, id: 24 })
})
