import { expect, it } from 'vitest'

import {
  eligibleDay,
  localDate,
  localTime,
  movePeriod,
  parsePeriod,
  periodMonths,
  utcBounds,
} from '../../src/timeline/calendar'

const periodOf = (query: string, fallback?: string) =>
  parsePeriod(new URLSearchParams(query), fallback)

it.each([
  ['2026-11-01T02:59:59Z', '2026-10-31'],
  ['2026-11-01T03:00:00Z', '2026-11-01'],
  ['2026-12-01T02:59:59Z', '2026-11-30'],
  ['2026-12-01T03:00:00Z', '2026-12-01'],
  ['2018-11-04T02:59:59Z', '2018-11-03'],
  ['2018-11-04T03:00:00Z', '2018-11-04'],
  ['2019-02-17T01:59:59Z', '2019-02-16'],
  ['2019-02-17T02:00:00Z', '2019-02-16'],
])('assigns %s to the civil date %s', (instant, date) => {
  expect(localDate(instant)).toBe(date)
})

it.each([
  ['2018-11-04T02:59:59Z', '23:59:59'],
  ['2018-11-04T03:00:00Z', '01:00:00'],
  ['2019-02-17T01:59:59Z', '23:59:59'],
  ['2019-02-17T02:00:00Z', '23:00:00'],
  ['2026-11-01T03:00:00.123Z', '00:00:00'],
])('shows %s as the local time %s', (instant, time) => {
  expect(localTime(instant)).toBe(time)
})

it.each([
  [
    'from=2026-11-28&to=2026-12-02',
    { start: '2026-11-28T03:00:00Z', end: '2026-12-03T03:00:00Z' },
  ],
  ['month=2026-11', { start: '2026-11-01T03:00:00Z', end: '2026-12-01T03:00:00Z' }],
])('includes both ends of %s', (query, bounds) => {
  expect(utcBounds(periodOf(query, '2026-10'))).toEqual(bounds)
})

it('lists the months of an interval from the newest', () => {
  expect(periodMonths(periodOf('from=2026-11-28&to=2026-12-02'))).toEqual([
    '2026-12',
    '2026-11',
  ])
})

it('uses the given month when the address has no period', () => {
  expect(periodOf('', '2026-10')).toEqual({
    kind: 'month',
    from: '2026-10-01',
    to: '2026-10-31',
  })
  expect(() => periodOf('')).toThrow('Missing calendar period')
})

it('moves an interval by its number of days', () => {
  expect(movePeriod(periodOf('from=2026-11-28&to=2026-12-02'), -1)).toMatchObject({
    from: '2026-11-23',
    to: '2026-11-27',
  })
})

it.each([
  ['month=2026-11', 1, { kind: 'month', from: '2026-12-01', to: '2026-12-31' }],
  ['month=2026-11', -1, { kind: 'month', from: '2026-10-01', to: '2026-10-31' }],
  ['year=2024', 1, { kind: 'year', from: '2025-01-01', to: '2025-12-31' }],
  ['year=2024', -1, { kind: 'year', from: '2023-01-01', to: '2023-12-31' }],
  ['date=2026-11-15', 1, { kind: 'date', from: '2026-11-16', to: '2026-11-16' }],
] as const)('moves %s by %i', (query, step, moved) => {
  expect(movePeriod(periodOf(query), step)).toEqual(moved)
})

it.each([
  ['2026-12-20T10:59:59Z', '2026-12-18'],
  ['2026-12-20T11:00:00Z', '2026-12-19'],
  ['2024-03-01T11:00:00Z', '2024-02-29'],
  ['2018-11-05T10:00:00Z', '2018-11-04'],
])('makes yesterday eligible only from 08:00 in São Paulo: %s', (instant, day) => {
  expect(eligibleDay(instant)).toBe(day)
})

it.each([
  ['date=not-a-date', 'Invalid calendar date'],
  ['date=2026-12-19T10:00', 'Invalid calendar date'],
  ['date=%2B002026-12-19', 'Invalid calendar date'],
  ['month=2026-1', 'Invalid calendar month'],
  ['month=2026-12-01', 'Invalid calendar month'],
  ['month=%2B002026-12', 'Invalid calendar month'],
  ['year=x2026', 'Invalid calendar year'],
  ['year=2026x', 'Invalid calendar year'],
  ['year=26', 'Invalid calendar year'],
  ['month=2026-11&year=2026', 'Conflicting periods'],
  ['date=2026-12-19&from=2026-12-01&to=2026-12-19', 'Conflicting periods'],
  ['from=2026-11-30&to=2026-11-01', 'Reversed interval'],
  ['date=2026-11-01&date=2026-11-02', 'Repeated period parameter'],
  ['year=2025&year=2026', 'Repeated period parameter'],
  ['from=2026-12-01&from=2026-12-02&to=2026-12-19', 'Repeated period parameter'],
  ['from=2026-12-01&to=2026-12-18&to=2026-12-19', 'Repeated period parameter'],
  ['from=2026-11-01', 'Incomplete interval'],
  ['to=2026-11-01', 'Incomplete interval'],
])('explains why the period %s is refused', (query, reason) => {
  expect(() => periodOf(query, '2026-10')).toThrow(reason)
})
