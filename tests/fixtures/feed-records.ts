import { normalizeEvent, NormalizedEvent } from '../../scripts/timeline/normalize'

import { renan } from './public-activity'
import { routedClient } from './routed-client'
import { pushEvent, watchEvent } from './sync-harness'

type Payload = Record<string, unknown>

export type FeedRecord = Payload & { payload: Payload }

export const recordedAt = '2026-12-20T12:00:00Z'

export const actedAt = '2026-12-20T09:30:00Z'

export const fork = { id: 43, full_name: 'example/fork' }

export const feedRecord = (
  type: string,
  payload: Payload,
  overrides: Payload = {},
): FeedRecord => watchEvent('800', recordedAt, { type, payload, ...overrides })

const pull = { number: 7, title: 'Pull title', user: renan }

const issue = { number: 8, title: 'Issue title', user: renan }

const pullAddress = 'https://github.com/example/project/pull/7'

const completePull = (action: string, details: Payload): FeedRecord =>
  feedRecord('PullRequestEvent', { action, pull_request: { ...pull, ...details } })

const issueRecord = (action: string): FeedRecord =>
  feedRecord('IssuesEvent', { action, issue: { ...issue, created_at: actedAt } })

// One complete record per published action: none of them needs a detail.
const records = {
  pr_opened: completePull('opened', { created_at: actedAt }),
  pr_merged: completePull('closed', { merged: true, merged_at: actedAt }),
  pr_closed: completePull('closed', { merged: false }),
  pr_reopened: completePull('reopened', {}),
  issue_opened: issueRecord('opened'),
  issue_closed: issueRecord('closed'),
  issue_reopened: issueRecord('reopened'),
  review: feedRecord('PullRequestReviewEvent', {
    action: 'submitted',
    pull_request: pull,
    review: {
      id: 22,
      user: renan,
      state: 'APPROVED',
      submitted_at: actedAt,
      html_url: pullAddress + '#pullrequestreview-22',
    },
  }),
  review_comment: feedRecord('PullRequestReviewCommentEvent', {
    action: 'created',
    pull_request: pull,
    comment: {
      id: 23,
      user: renan,
      created_at: actedAt,
      html_url: pullAddress + '#discussion_r23',
    },
  }),
  issue_comment: feedRecord('IssueCommentEvent', {
    action: 'created',
    issue,
    comment: {
      id: 24,
      user: renan,
      created_at: actedAt,
      html_url: 'https://github.com/example/project/issues/8#issuecomment-24',
    },
  }),
  release: feedRecord('ReleaseEvent', {
    action: 'published',
    release: { id: 25, name: 'Version 1', tag_name: 'v1' },
  }),
  ref_created: feedRecord('CreateEvent', { ref_type: 'branch', ref: 'main' }),
  ref_deleted: feedRecord('DeleteEvent', { ref_type: 'tag', ref: 'old' }),
  fork: feedRecord('ForkEvent', { forkee: fork }),
  star: feedRecord('WatchEvent', { action: 'started' }),
  push: pushEvent('800', recordedAt),
}

export type PublishedType = keyof typeof records

export const completeRecords: Record<PublishedType, FeedRecord> = records

export const publishedTypes = Object.keys(records) as PublishedType[]

export const address = 'https://github.com/example/project'

export async function normalizedWith(
  record: unknown,
  routes: Record<string, unknown> = {},
  source: 'rest-events' | 'gharchive' = 'rest-events',
): Promise<NormalizedEvent & { paths: string[] }> {
  const { client, paths } = routedClient(routes)
  return { ...(await normalizeEvent(client, record, source)), paths }
}

export const pullRecord = (action: string, pull: unknown, number?: number): FeedRecord =>
  feedRecord('PullRequestEvent', { action, number, pull_request: pull })
