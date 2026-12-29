import { expect, it } from 'vitest'

import { normalizeEvent } from '../../scripts/timeline/normalize'
import { reconcile } from '../../src/timeline/reconcile'
import { githubClient } from '../fixtures/github-routes'
import { pr, renan, repo } from '../fixtures/public-activity'
import { watchEvent } from '../fixtures/sync-harness'

it('uses authoritative merge data, preserves repeated closes/reopens, and never infers merging from an update', async () => {
  const { client } = githubClient({
    '/repos/example/project': repo,
    '/repos/example/project/pulls/7': { ...pr, merged_by: renan },
  })
  const event = {
    id: '100',
    type: 'PullRequestEvent',
    actor: renan,
    repo: { id: 42, name: 'example/project' },
    created_at: '2026-11-30T12:28:53Z',
    payload: { action: 'closed', number: 7, pull_request: { merged: true } },
  }
  const merge = await normalizeEvent(client, event, 'rest-events')
  expect(merge.events.map((row) => [row.type, row.timestamp, row.relationship])).toEqual([
    ['pr_merged', '2026-11-30T12:28:52Z', 'actor'],
  ])
  const close = await normalizeEvent(
    client,
    {
      ...event,
      id: '99',
      created_at: '2026-11-30T12:15:00Z',
      payload: { ...event.payload, pull_request: { merged: false } },
    },
    'gharchive',
  )
  const reopen = await normalizeEvent(
    client,
    {
      ...event,
      id: '98',
      created_at: '2026-11-30T12:20:00Z',
      payload: { ...event.payload, action: 'reopened' },
    },
    'gharchive',
  )
  expect(
    reconcile([], [...merge.events, ...close.events, ...reopen.events]).events.map(
      (row) => row.type,
    ),
  ).toEqual(['pr_merged', 'pr_reopened', 'pr_closed'])
})

const fork = {
  id: 43,
  full_name: 'example/fork',
  private: false,
  visibility: 'public',
  html_url: 'https://github.com/example/fork',
}

const publicRecords = {
  '/repos/example/project': repo,
  '/repos/example/fork': fork,
  '/repos/example/project/issues/8': {
    number: 8,
    user: renan,
    title: 'Issue title',
    created_at: '2026-11-30T13:00:00Z',
    html_url: 'https://github.com/example/project/issues/8',
  },
  '/repos/example/project/pulls/7': pr,
  '/repos/example/project/pulls/7/reviews/22': {
    id: 22,
    user: renan,
    state: 'APPROVED',
    submitted_at: '2026-11-30T13:00:00Z',
    html_url: pr.html_url + '#pullrequestreview-22',
  },
  '/repos/example/project/pulls/comments/23': {
    id: 23,
    user: renan,
    created_at: '2026-11-30T13:00:00Z',
    html_url: pr.html_url + '#discussion_r23',
    body: 'excluded body',
  },
  '/repos/example/project/issues/comments/24': {
    id: 24,
    user: renan,
    created_at: '2026-11-30T13:00:00Z',
    html_url: 'https://github.com/example/project/issues/8#issuecomment-24',
    body: 'excluded body',
  },
  '/repos/example/project/releases/25': {
    id: 25,
    tag_name: 'v1',
    name: 'Version 1',
    html_url: 'https://github.com/example/project/releases/tag/v1',
  },
  '/repos/example/project/git/ref/heads/main': { ref: 'refs/heads/main' },
}

it.each([
  ['IssuesEvent', 'issue_opened', { action: 'opened', issue: { number: 8 } }],
  ['IssuesEvent', 'issue_closed', { action: 'closed', issue: { number: 8 } }],
  ['IssuesEvent', 'issue_reopened', { action: 'reopened', issue: { number: 8 } }],
  [
    'PullRequestReviewEvent',
    'review',
    { action: 'submitted', pull_request: { number: 7 }, review: { id: 22 } },
  ],
  [
    'PullRequestReviewCommentEvent',
    'review_comment',
    { action: 'created', pull_request: { number: 7 }, comment: { id: 23 } },
  ],
  [
    'IssueCommentEvent',
    'issue_comment',
    { action: 'created', issue: { number: 8 }, comment: { id: 24 } },
  ],
  ['ReleaseEvent', 'release', { action: 'published', release: { id: 25 } }],
  ['CreateEvent', 'ref_created', { ref_type: 'branch', ref: 'main' }],
  ['DeleteEvent', 'ref_deleted', { ref_type: 'tag', ref: 'old' }],
  ['ForkEvent', 'fork', { forkee: fork }],
  ['WatchEvent', 'star', { action: 'started' }],
])(
  'normalizes a public %s to %s using resource IDs and factual links',
  async (type, expected, payload) => {
    const { client } = githubClient(publicRecords)

    const result = await normalizeEvent(
      client,
      watchEvent('200', '2026-11-30T13:00:00Z', { type, payload }),
      'rest-events',
    )

    expect(result.events.map((event) => event.type)).toEqual([expected])
    expect(result.events[0].url).toMatch(/^https:\/\/github\.com\/example\//)
    expect(JSON.stringify(result.events)).not.toContain('excluded body')
  },
)
