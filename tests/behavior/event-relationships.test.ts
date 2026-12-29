import { expect, it } from 'vitest'

import {
  eventSchema,
  subjectId,
  subjectLogin,
  type TimelineEvent,
} from '../../src/timeline/events'
import { opening } from '../fixtures/activity'

const renan = { id: subjectId, login: subjectLogin }
const maintainer = { id: 9, login: 'maintainer' }
const commit = { type: 'commit', resource: { sha: 'a'.repeat(40) } } as const
const merge = { type: 'pr_merged', relationship: 'accepted_pr' } as const

it.each<[string, Partial<TimelineEvent>]>([
  ['an opening by someone else', { actor: maintainer }],
  ['an opening dated on another day', { localDate: '2026-11-29' }],
  ['an opening said to be only authored', { relationship: 'author', author: renan }],
  ['a commit without an author', { ...commit, relationship: 'author' }],
  [
    'a commit by someone else',
    { ...commit, relationship: 'author', author: maintainer } as Partial<TimelineEvent>,
  ],
  [
    'an opening said to be accepted',
    { relationship: 'accepted_pr', actor: maintainer, author: renan },
  ],
  ['a merge accepted by its own author', { ...merge, actor: renan, author: renan }],
  ['an accepted merge without an author', { ...merge, actor: maintainer }],
  [
    'an accepted merge of someone else',
    { ...merge, actor: maintainer, author: maintainer },
  ],
])('rejects %s', (_, fields) => {
  const parsed = eventSchema.safeParse(opening(fields))

  expect(parsed.success).toBe(false)
  expect(parsed.error?.issues[0]).toMatchObject({
    code: 'custom',
    message: 'Invalid event date, public link, or identity',
  })
})
