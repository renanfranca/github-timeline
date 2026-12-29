import { expect, it } from 'vitest'

import { opening } from '../fixtures/activity'
import { selected, selectionOf } from '../fixtures/selections'

it.each([
  'month=2026-11&year=2026',
  'month=2026-11&month=2026-12',
  'date=2026-02-30',
  'from=2026-11-01',
  'to=2026-11-30',
  'from=2026-12-01&to=2026-11-01',
  'type=unknown',
  'type=',
  'type=pr_approved',
  'type=constructor',
  'q=a&q=b',
  'type=all&type=star',
  'type=pr_accepted&type=pr_accepted',
])('refuses the malformed or conflicting selection %s', (query) => {
  expect(() => selectionOf(query)).toThrow()
})

it.each([
  ['date=2026-11-30', ['november']],
  ['month=2026-11', ['november', 'older']],
  ['year=2026', ['december', 'november', 'older']],
  ['from=2026-11-28&to=2026-12-02', ['december', 'november']],
])('includes both ends of the selection %s', (query, ids) => {
  const events = [
    opening({ id: 'later', timestamp: '2027-01-01T03:00:00Z', localDate: '2027-01-01' }),
    opening({
      id: 'december',
      timestamp: '2026-12-01T03:00:00Z',
      localDate: '2026-12-01',
    }),
    opening({
      id: 'november',
      timestamp: '2026-12-01T02:59:59Z',
      localDate: '2026-11-30',
    }),
    opening({ id: 'older', timestamp: '2026-11-28T02:59:59Z', localDate: '2026-11-27' }),
  ]

  expect(selected(events, query)).toMatchObject({ address: query, ids })
})

it('refuses a repeated filter', () => {
  expect(() => selectionOf('repo=a&repo=b')).toThrow('Repeated filter')
})

it('accepts a repository of 250 characters and a text of 1,000', () => {
  expect(selectionOf('repo=' + 'a'.repeat(250)).repo).toHaveLength(250)
  expect(selectionOf('q=' + 'a'.repeat(1000)).q).toHaveLength(1000)
})

it.each([
  ['repository', 'repo=' + 'a'.repeat(251)],
  ['text', 'q=' + 'a'.repeat(1001)],
])('refuses a longer %s', (_, query) => {
  expect(() => selectionOf(query)).toThrow('Filter too long')
})
