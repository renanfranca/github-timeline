import { expect, it } from 'vitest'

import {
  eventSchema,
  monthSchema,
  repositorySchema,
  subjectLogin,
} from '../../src/timeline/events'
import { opening } from '../fixtures/activity'

const commitOf = (sha: string) => opening({ type: 'commit', resource: { sha } })
const hash = 'a'.repeat(40)

it('follows the activity of one account', () => {
  expect(subjectLogin).toBe('renanfranca')
})

it.each(['bad!owner/repo', 'owner/repo!', 'owner'])(
  'refuses the repository name %s',
  (name) => {
    expect(repositorySchema.safeParse({ name }).success).toBe(false)
  },
)

it.each(['x2026-01', '2026-011', '2026-13'])('refuses the month %s', (month) => {
  expect(monthSchema.safeParse(month).success).toBe(false)
})

it.each(['z' + hash, hash + 'z', 'a'.repeat(39)])('refuses the commit %s', (sha) => {
  expect(eventSchema.safeParse(commitOf(sha)).success).toBe(false)
  expect(eventSchema.safeParse(commitOf(hash)).success).toBe(true)
})
