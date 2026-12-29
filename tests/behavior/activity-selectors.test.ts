import { expect, it } from 'vitest'

import { eventSchema, type TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { selected } from '../fixtures/selections'

type Fields = [id: string, type: TimelineEvent['type'], resource?: object]

const actions = (rows: Fields[]): TimelineEvent[] =>
  rows.map(([id, type, resource = { number: 7 }]) =>
    eventSchema.parse(opening({ id, type, resource } as Partial<TimelineEvent>)),
  )

const references = actions([
  ['repo-created', 'ref_created', { kind: 'repository' }],
  ['repo-deleted', 'ref_deleted', { kind: 'repository' }],
  ['branch-created', 'ref_created', { kind: 'branch', ref: 'feature' }],
  ['branch-deleted', 'ref_deleted', { kind: 'branch', ref: 'feature' }],
  ['tag-created', 'ref_created', { kind: 'tag', ref: 'v1' }],
  ['tag-deleted', 'ref_deleted', { kind: 'tag', ref: 'v1' }],
  ['push', 'push', { ref: 'feature' }],
])

it.each([
  ['type=ref_created', ['branch-created', 'repo-created', 'tag-created']],
  ['type=ref_deleted', ['branch-deleted', 'repo-deleted', 'tag-deleted']],
  ['type=repository_created', ['repo-created']],
  ['type=repository_deleted', ['repo-deleted']],
  ['type=branch_created', ['branch-created']],
  ['type=branch_deleted', ['branch-deleted']],
  ['type=tag_created', ['tag-created']],
  ['type=tag_deleted', ['tag-deleted']],
])('selects each kind of reference with %s', (query, ids) => {
  expect(selected(references, query)).toMatchObject({ address: query, ids })
})

const reviews = actions([
  ['approved', 'review', { number: 7, id: 1, outcome: 'APPROVED' }],
  ['changes', 'review', { number: 7, id: 2, outcome: 'CHANGES_REQUESTED' }],
  ['commented', 'review', { number: 7, id: 3, outcome: 'COMMENTED' }],
  ['dismissed', 'review', { number: 7, id: 4, outcome: 'DISMISSED' }],
  ['missing', 'review', { number: 7, id: 5 }],
  ['unknown', 'review', { number: 7, id: 6, outcome: 'OTHER' }],
  ['review-comment', 'review_comment', { number: 7, id: 7 }],
  ['conversation', 'issue_comment', { number: 7, id: 8 }],
])

it.each([
  [
    'type=review',
    ['approved', 'changes', 'commented', 'dismissed', 'missing', 'unknown'],
  ],
  ['type=review_approved', ['approved']],
  ['type=review_changes_requested', ['changes']],
  ['type=review_commented', ['commented']],
  ['type=review_dismissed', ['dismissed']],
  ['type=review_comment', ['review-comment']],
  ['type=issue_comment', ['conversation']],
])('selects submitted reviews apart from comments with %s', (query, ids) => {
  expect(selected(reviews, query)).toMatchObject({ address: query, ids })
})

const everyType = actions([
  ['01', 'pr_opened'],
  ['02', 'pr_merged'],
  ['03', 'pr_closed'],
  ['04', 'pr_reopened'],
  ['05', 'review', { number: 7, id: 1 }],
  ['06', 'review_comment', { number: 7, id: 2 }],
  ['07', 'issue_opened'],
  ['08', 'issue_closed'],
  ['09', 'issue_reopened'],
  ['10', 'issue_comment', { number: 7, id: 3 }],
  ['11', 'commit', { sha: 'a'.repeat(40) }],
  ['12', 'push', { ref: 'main' }],
  ['13', 'release', { id: 4 }],
  ['14', 'ref_created', { kind: 'branch', ref: 'feature' }],
  ['15', 'ref_deleted', { kind: 'tag', ref: 'v1' }],
  ['16', 'star', {}],
  ['17', 'fork', { fork: { name: 'renanfranca/project' } }],
])
const contributions = '01 02 03 04 05 06 07 08 09 10 11 12 13 14 15'.split(' ')

it.each([
  ['type=pr_opened', ['01']],
  ['type=pr_merged', ['02']],
  ['type=pr_closed', ['03']],
  ['type=pr_reopened', ['04']],
  ['type=review', ['05']],
  ['type=review_comment', ['06']],
  ['type=issue_opened', ['07']],
  ['type=issue_closed', ['08']],
  ['type=issue_reopened', ['09']],
  ['type=issue_comment', ['10']],
  ['type=commit', ['11']],
  ['type=push', ['12']],
  ['type=release', ['13']],
  ['type=ref_created', ['14']],
  ['type=ref_deleted', ['15']],
  ['type=star', ['16']],
  ['type=fork', ['17']],
  ['', contributions],
  ['type=all', [...contributions, '16', '17']],
])('selects among every type of action with "%s"', (query, ids) => {
  expect(selected(everyType, query)).toMatchObject({ address: query, ids })
})
