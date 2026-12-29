import { expect, it } from 'vitest'

import { mergedRows, type Row } from '../fixtures/coverage-rows'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-coverage-')
const merged = (...steps: Row[]): Row[] => mergedRows(temporaryRoot(), ...steps)
const expired = ['events-missed-window', 'events-retention-limit']

it.each<[string, Row, Row, Row[]]>([
  [
    'keeps a consultation over a later failure inside it',
    ['S', '01-30', 'ok'],
    ['S', '10-12', 'part', 'search-failed'],
    [['S', '01-30', 'ok']],
  ],
  [
    'records only the days of a failure before a consultation',
    ['S', '10-20', 'ok'],
    ['S', '05-10', 'part', 'search-failed'],
    [
      ['S', '05-09', 'part', 'search-failed'],
      ['S', '10-20', 'ok'],
    ],
  ],
  [
    'records only the days of a failure after a consultation',
    ['S', '10-20', 'ok'],
    ['S', '20-25', 'part', 'search-failed'],
    [
      ['S', '10-20', 'ok'],
      ['S', '21-25', 'part', 'search-failed'],
    ],
  ],
  [
    'replaces the middle of an earlier failure',
    ['S', '10-20', 'part', 'search-failed'],
    ['S', '12-15', 'ok'],
    [
      ['S', '10-11', 'part', 'search-failed'],
      ['S', '12-15', 'ok'],
      ['S', '16-20', 'part', 'search-failed'],
    ],
  ],
  [
    'does not mix two sources',
    ['E', '01-30', 'ok'],
    ['S', '05-06', 'part', 'search-failed'],
    [
      ['E', '01-30', 'ok'],
      ['S', '05-06', 'part', 'search-failed'],
    ],
  ],
  [
    'does not join adjacent days of two sources',
    ['E', '01-10', 'ok'],
    ['S', '11-20', 'ok'],
    [
      ['E', '01-10', 'ok'],
      ['S', '11-20', 'ok'],
    ],
  ],
  [
    'does not join adjacent days with another status',
    ['S', '01-10', 'part', 'search-failed'],
    ['S', '11-20', 'late', 'search-failed'],
    [
      ['S', '01-10', 'part', 'search-failed'],
      ['S', '11-20', 'late', 'search-failed'],
    ],
  ],
  [
    'does not join days that are not adjacent',
    ['S', '01-10', 'ok'],
    ['S', '12-20', 'ok'],
    [
      ['S', '01-10', 'ok'],
      ['S', '12-20', 'ok'],
    ],
  ],
  [
    'joins adjacent days with the same outcome',
    ['S', '11-20', 'ok'],
    ['S', '01-10', 'ok'],
    [['S', '01-20', 'ok']],
  ],
])('%s', (_, first, second, expected) => {
  expect(merged(first, second)).toEqual(expected)
})

it('absorbs a failed search inside a consulted period', () => {
  const consultation: Row = ['S', '01-30', 'ok']

  expect(merged(consultation, ['S', '05-05', 'part', 'search-failed'])).toEqual([
    consultation,
  ])
})

it('keeps what the feed knew when its window has passed', () => {
  const known: Row = ['E', '10-20', 'part', 'events-failed']

  expect(merged(known, ['E', '01-30', 'part', ...expired])).toEqual([
    ['E', '01-09', 'part', ...expired],
    known,
    ['E', '21-30', 'part', ...expired],
  ])
})

it.each<[Row]>([
  [['E', '10-20', 'late', ...expired]],
  [['S', '10-20', 'part', ...expired]],
  [['E', '10-20', 'part', ...expired, 'other']],
  [['E', '10-20', 'part', 'events-retention-limit']],
])('replaces what was known with %o, which is not an expired feed', (incoming) => {
  const known: Row = [incoming[0], '10-20', 'part', 'earlier-failure']

  expect(merged(known, incoming)).toEqual([incoming])
})
