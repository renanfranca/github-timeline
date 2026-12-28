import { expect, it } from 'vitest'

import { mergedRows, type Row } from '../fixtures/coverage-rows'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-coverage-')
const merged = (...steps: Row[]): Row[] => mergedRows(temporaryRoot(), ...steps)
const declared = 'archive-declared-full'

it.each([
  ['archive-invalid-record'],
  ['archive-invalid-or-failed-record'],
  ['identity-conflict'],
  ['unverified-commit'],
  ['unverified-pr-transition'],
  ['unverified-commit-comparison'],
])('replaces part of a full archive import that reported %s', (reason) => {
  const rows = merged(
    ['A', '01-30', 'part', declared, reason],
    ['A', '05-06', 'part', 'unsupported-event'],
  )

  expect(rows).toEqual([
    ['A', '01-04', 'part', declared, reason],
    ['A', '05-06', 'part', 'unsupported-event'],
    ['A', '07-30', 'part', declared, reason],
  ])
})

it.each<[Row]>([[['A', '01-30', 'late', declared]], [['S', '01-30', 'part', declared]]])(
  'replaces part of %o, which is not a full archive import',
  ([source, days, ...rest]) => {
    const rows = merged([source, days, ...rest], [source, '05-06', 'part', 'other'])

    expect(rows.map((row) => row[1])).toEqual(['01-04', '05-06', '07-30'])
  },
)

it('replaces earlier failures with a full archive import', () => {
  const full: Row = ['A', '01-30', 'part', declared, 'unsupported-event']

  expect(merged(['A', '05-06', 'part', 'archive-failed'], full)).toEqual([full])
})

it('keeps a full archive import over a later sample that found nothing wrong', () => {
  const full: Row = ['A', '01-30', 'part', declared]

  expect(merged(full, ['A', '05-06', 'part', 'unsupported-event'])).toEqual([full])
})

it.each([['archive-invalid-record'], ['request-failed'], ['identity-conflict']])(
  'records the problem %s beside the archive consultation it was found in',
  (reason) => {
    const sample: Row = ['A', '05-25', 'part', reason]

    const rows = merged(['A', '10-20', 'ok'], sample, sample)

    expect(rows).toEqual([
      ['A', '05-09', 'part', reason],
      ['A', '10-20', 'ok'],
      ['A', '10-25', 'part', reason],
    ])
  },
)

it.each<[Row, Row]>([
  [
    ['A', '10-20', 'ok'],
    ['A', '20-20', 'part', 'archive-failed'],
  ],
  [
    ['A', '10-20', 'ok'],
    ['A', '10-10', 'part', 'archive-failed'],
  ],
  [
    ['A', '10-20', 'ok'],
    ['A', '21-22', 'part', 'archive-failed'],
  ],
  [
    ['A', '10-20', 'ok'],
    ['A', '08-09', 'part', 'archive-failed'],
  ],
  [
    ['A', '10-20', 'ok'],
    ['A', '24-25', 'part', 'archive-failed'],
  ],
  [
    ['S', '01-30', 'ok'],
    ['A', '05-05', 'part', 'archive-failed'],
  ],
])('records once, beside %o, the problem %o', (consultation, problem) => {
  const rows = merged(consultation, problem)

  expect(rows).toHaveLength(2)
  expect(rows).toEqual(expect.arrayContaining([consultation, problem]))
})
