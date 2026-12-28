import { expect, it } from 'vitest'

import {
  consultationThrough,
  dayRangeSchema,
  missingRanges,
  pendingSlice,
  unionRanges,
} from '../../scripts/timeline/day-progress'

const range = (from: string, to: string) => ({ from, to })

it('accepts a single settled day and refuses a reversed interval', () => {
  const singleDay = dayRangeSchema.safeParse(range('2026-12-10', '2026-12-10'))
  const reversed = dayRangeSchema.safeParse(range('2026-12-11', '2026-12-10'))

  expect(singleDay.success).toBe(true)
  expect(reversed.error?.issues.map((issue) => issue.message)).toEqual([
    'Reversed settled interval',
  ])
})

it.each([
  [
    'joins adjacent days given out of order',
    [range('2026-12-03', '2026-12-04'), range('2026-12-01', '2026-12-02')],
    [range('2026-12-01', '2026-12-04')],
  ],
  [
    'keeps ranges apart when a day lies between them',
    [range('2026-12-01', '2026-12-02'), range('2026-12-04', '2026-12-05')],
    [range('2026-12-01', '2026-12-02'), range('2026-12-04', '2026-12-05')],
  ],
  [
    'keeps the wider range when it contains the next one',
    [range('2026-12-01', '2026-12-10'), range('2026-12-03', '2026-12-05')],
    [range('2026-12-01', '2026-12-10')],
  ],
  [
    'extends an overlapping range to the later end',
    [range('2026-12-01', '2026-12-05'), range('2026-12-03', '2026-12-10')],
    [range('2026-12-01', '2026-12-10')],
  ],
])('%s', (_, ranges, expected) => {
  expect(unionRanges(ranges)).toEqual(expected)
})

it('merges ranges without changing the ones it received', () => {
  const settled = [range('2026-12-01', '2026-12-02'), range('2026-12-03', '2026-12-04')]

  unionRanges(settled)

  expect(settled).toEqual([
    range('2026-12-01', '2026-12-02'),
    range('2026-12-03', '2026-12-04'),
  ])
})

it.each([
  ['nothing was settled', undefined, [range('2026-12-05', '2026-12-10')]],
  ['every day was settled', [range('2026-12-05', '2026-12-10')], []],
  [
    'a middle stretch was settled',
    [range('2026-12-07', '2026-12-08')],
    [range('2026-12-05', '2026-12-06'), range('2026-12-09', '2026-12-10')],
  ],
  [
    'only the first day was settled',
    [range('2026-12-01', '2026-12-05')],
    [range('2026-12-06', '2026-12-10')],
  ],
  [
    'only the last day was settled',
    [range('2026-12-10', '2026-12-20')],
    [range('2026-12-05', '2026-12-09')],
  ],
  [
    'settled days fall outside the interval',
    [range('2026-12-01', '2026-12-03'), range('2026-12-12', '2026-12-20')],
    [range('2026-12-05', '2026-12-10')],
  ],
])('lists the missing days when %s', (_, settled, expected) => {
  expect(missingRanges(range('2026-12-05', '2026-12-10'), settled)).toEqual(expected)
})

it('recovers the oldest pending month first, up to its last day', () => {
  const pending = range('2026-10-15', '2026-12-10')

  expect(pendingSlice(pending, [])).toEqual(range('2026-10-15', '2026-10-31'))
  expect(pendingSlice(pending, [range('2026-10-15', '2026-11-30')])).toEqual(
    range('2026-12-01', '2026-12-10'),
  )
})

it('backfills the newest pending month first, from its first day', () => {
  const pending = range('2026-10-15', '2026-12-10')

  expect(pendingSlice(pending, [], true)).toEqual(range('2026-12-01', '2026-12-10'))
  expect(pendingSlice(pending, [range('2026-11-01', '2026-12-10')], true)).toEqual(
    range('2026-10-15', '2026-10-31'),
  )
})

it('has no pending slice for a settled or reversed interval', () => {
  const settled = [range('2026-12-01', '2026-12-31')]

  expect(pendingSlice(range('2026-12-05', '2026-12-10'), settled)).toBeUndefined()
  expect(pendingSlice(range('2026-12-10', '2026-12-05'), [])).toBeUndefined()
  expect(pendingSlice(range('2026-12-10', '2026-12-05'), settled)).toBeUndefined()
})

it.each([
  [
    'every day when both sources settled them',
    range('2026-12-01', '2026-12-10'),
    range('2026-12-01', '2026-12-10'),
    '2026-12-10',
  ],
  [
    'the day before the earliest Search gap',
    range('2026-12-01', '2026-12-08'),
    range('2026-12-01', '2026-12-04'),
    '2026-12-04',
  ],
  [
    'the day before the earliest Events gap',
    range('2026-12-01', '2026-12-04'),
    range('2026-12-01', '2026-12-08'),
    '2026-12-04',
  ],
  [
    'the first day when only that one settled',
    range('2026-12-01', '2026-12-01'),
    range('2026-12-01', '2026-12-01'),
    '2026-12-01',
  ],
  [
    'nothing when the first day is still missing',
    range('2026-12-02', '2026-12-10'),
    range('2026-12-01', '2026-12-10'),
    null,
  ],
])('considers consulted %s', (_, events, search, expected) => {
  const settled = { 'rest-events': [events], 'rest-search': [search] }

  expect(consultationThrough('2026-12-01', '2026-12-10', settled)).toBe(expected)
})
