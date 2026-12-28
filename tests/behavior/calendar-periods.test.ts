import { describe, expect, it } from 'vitest'
import {
  localDate,
  localTime,
  parsePeriod,
  utcBounds,
  movePeriod,
  periodMonths,
} from '../../src/timeline/calendar'
import { parseSelection, filterEvents, selectionParams } from '../../src/timeline/filters'
import { opening } from '../fixtures/activity'

describe('local activity calendar', () => {
  it('assigns UTC instants to the correct civil date at month and historic DST boundaries', () => {
    const instants = [
      '2026-11-01T02:59:59Z',
      '2026-11-01T03:00:00Z',
      '2026-12-01T02:59:59Z',
      '2026-12-01T03:00:00Z',
      '2018-11-04T02:59:59Z',
      '2018-11-04T03:00:00Z',
      '2019-02-17T01:59:59Z',
      '2019-02-17T02:00:00Z',
    ]
    expect(instants.map(localDate)).toEqual([
      '2026-10-31',
      '2026-11-01',
      '2026-11-30',
      '2026-12-01',
      '2018-11-03',
      '2018-11-04',
      '2019-02-16',
      '2019-02-16',
    ])
    expect(instants.slice(4).map(localTime)).toEqual([
      '23:59:59',
      '01:00:00',
      '23:59:59',
      '23:00:00',
    ])
    expect(localTime('2026-11-01T03:00:00.123Z')).toBe('00:00:00')
  })
})

it('selects only real inclusive civil intervals and moves by their calendar length', () => {
  const period = parsePeriod(
    new URLSearchParams('from=2026-11-28&to=2026-12-02'),
    '2026-10',
  )
  expect(utcBounds(period)).toEqual({
    start: '2026-11-28T03:00:00Z',
    end: '2026-12-03T03:00:00Z',
  })
  expect(periodMonths(period)).toEqual(['2026-12', '2026-11'])
  expect(movePeriod(period, -1)).toMatchObject({ from: '2026-11-23', to: '2026-11-27' })
  expect(utcBounds(parsePeriod(new URLSearchParams('month=2026-11'), '2026-10'))).toEqual(
    {
      start: '2026-11-01T03:00:00Z',
      end: '2026-12-01T03:00:00Z',
    },
  )
  for (const [query, message] of [
    ['date=not-a-date', 'Invalid calendar date'],
    ['month=2026-1', 'Invalid calendar month'],
    ['year=x2026', 'Invalid calendar year'],
    ['year=2026x', 'Invalid calendar year'],
    ['year=26', 'Invalid calendar year'],
    ['month=2026-11&year=2026', 'Conflicting periods'],
    ['from=2026-11-30&to=2026-11-01', 'Reversed interval'],
    ['date=2026-11-01&date=2026-11-02', 'Repeated period parameter'],
    ['from=2026-11-01', 'Incomplete interval'],
    ['to=2026-11-01', 'Incomplete interval'],
  ] as const) {
    expect(() => parsePeriod(new URLSearchParams(query), '2026-10')).toThrow(message)
  }
  expect(() => parsePeriod(new URLSearchParams())).toThrow('Missing calendar period')
  expect(parsePeriod(new URLSearchParams(), '2026-10')).toEqual({
    kind: 'month',
    from: '2026-10-01',
    to: '2026-10-31',
  })
  const month = parsePeriod(new URLSearchParams('month=2026-11'))
  const year = parsePeriod(new URLSearchParams('year=2024'))
  const date = parsePeriod(new URLSearchParams('date=2026-11-15'))
  expect(movePeriod(month, 1)).toEqual({
    kind: 'month',
    from: '2026-12-01',
    to: '2026-12-31',
  })
  expect(movePeriod(month, -1)).toEqual({
    kind: 'month',
    from: '2026-10-01',
    to: '2026-10-31',
  })
  expect(movePeriod(year, 1)).toEqual({
    kind: 'year',
    from: '2025-01-01',
    to: '2025-12-31',
  })
  expect(movePeriod(year, -1)).toEqual({
    kind: 'year',
    from: '2023-01-01',
    to: '2023-12-31',
  })
  expect(movePeriod(date, 1)).toEqual({
    kind: 'date',
    from: '2026-11-16',
    to: '2026-11-16',
  })
})

it('makes yesterday eligible only from 08:00 in São Paulo, including leap days', async () => {
  const { eligibleDay } = await import('../../src/timeline/calendar')
  expect(eligibleDay('2026-12-20T10:59:59Z')).toBe('2026-12-18')
  expect(eligibleDay('2026-12-20T11:00:00Z')).toBe('2026-12-19')
  expect(eligibleDay('2024-03-01T11:00:00Z')).toBe('2024-02-29')
  expect(eligibleDay('2018-11-05T10:00:00Z')).toBe('2018-11-04')
})

it('rejects conflicting or malformed explicit periods and repeated or oversized filters', () => {
  for (const query of [
    'month=2026-11&year=2026',
    'month=2026-11&month=2026-12',
    'date=2026-02-30',
    'from=2026-11-01',
    'from=2026-12-01&to=2026-11-01',
    'type=unknown',
    'type=',
    'type=pr_approved',
    'type=constructor',
    'q=a&q=b',
    'type=all&type=star',
    'type=pr_accepted&type=pr_accepted',
    'repo=' + 'a'.repeat(251),
    'q=' + 'a'.repeat(1001),
  ]) {
    expect(() => parseSelection(new URLSearchParams(query))).toThrow()
  }
})

it('keeps explicit civil day, month, year and interval selection boundaries inclusive', () => {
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
  for (const [query, ids] of [
    ['date=2026-11-30', ['november']],
    ['month=2026-11', ['november', 'older']],
    ['year=2026', ['december', 'november', 'older']],
    ['from=2026-11-28&to=2026-12-02', ['december', 'november']],
  ] as const) {
    const selection = parseSelection(new URLSearchParams(query))
    expect(selectionParams(selection).toString()).toBe(query)
    expect(filterEvents(events, selection).map((event) => event.id)).toEqual(ids)
  }
})

it('reports exact errors for repeated filters and enforces exact repo and query length limits', () => {
  expect(() => parseSelection(new URLSearchParams('repo=a&repo=b'))).toThrow(
    'Repeated filter',
  )
  expect(
    parseSelection(new URLSearchParams('repo=' + 'a'.repeat(250))).repo,
  ).toHaveLength(250)
  expect(parseSelection(new URLSearchParams('q=' + 'a'.repeat(1000))).q).toHaveLength(
    1000,
  )
  expect(() => parseSelection(new URLSearchParams('repo=' + 'a'.repeat(251)))).toThrow(
    'Filter too long',
  )
  expect(() => parseSelection(new URLSearchParams('q=' + 'a'.repeat(1001)))).toThrow(
    'Filter too long',
  )
  expect(() => parseSelection(new URLSearchParams('to=2026-11-30'))).toThrow()
})

it.each([
  ['year=2025&year=2026', 'Repeated period parameter'],
  ['from=2026-12-01&from=2026-12-02&to=2026-12-19', 'Repeated period parameter'],
  ['from=2026-12-01&to=2026-12-18&to=2026-12-19', 'Repeated period parameter'],
  ['date=2026-12-19&from=2026-12-01&to=2026-12-19', 'Conflicting periods'],
  ['date=2026-12-19T10:00', 'Invalid calendar date'],
  ['date=%2B002026-12-19', 'Invalid calendar date'],
  ['month=2026-12-01', 'Invalid calendar month'],
  ['month=%2B002026-12', 'Invalid calendar month'],
])('explains why the period %s is refused', (query, reason) => {
  expect(() => parsePeriod(new URLSearchParams(query))).toThrow(reason)
})
