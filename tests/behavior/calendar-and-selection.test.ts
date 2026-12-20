import { describe, expect, it } from 'vitest'
import { localDate, localTime, parsePeriod, utcBounds, movePeriod, periodMonths } from '../../src/timeline/calendar'
import { parseSelection, filterEvents } from '../../src/timeline/filters'
import { opening } from '../fixtures/activity'

describe('local activity calendar', () => {
  it('assigns UTC instants to the correct civil date at month and historic DST boundaries', () => {
    const instants = [
      '2026-11-01T02:59:59Z', '2026-11-01T03:00:00Z',
      '2026-12-01T02:59:59Z', '2026-12-01T03:00:00Z',
      '2018-11-04T02:59:59Z', '2018-11-04T03:00:00Z',
      '2019-02-17T01:59:59Z', '2019-02-17T02:00:00Z',
    ]
    expect(instants.map(localDate)).toEqual(['2026-10-31', '2026-11-01', '2026-11-30', '2026-12-01', '2018-11-03', '2018-11-04', '2019-02-16', '2019-02-16'])
    expect(instants.slice(4).map(localTime)).toEqual(['23:59:59', '01:00:00', '23:59:59', '23:00:00'])
  })
})

it('selects only real inclusive civil intervals and moves by their calendar length', () => {
  const period = parsePeriod(new URLSearchParams('from=2026-11-28&to=2026-12-02'), '2026-10')
  expect(utcBounds(period)).toEqual({ start: '2026-11-28T03:00:00Z', end: '2026-12-03T03:00:00Z' })
  expect(periodMonths(period)).toEqual(['2026-12', '2026-11'])
  expect(movePeriod(period, -1)).toMatchObject({ from: '2026-11-23', to: '2026-11-27' })
  expect(utcBounds(parsePeriod(new URLSearchParams('month=2026-11'), '2026-10'))).toEqual({
    start: '2026-11-01T03:00:00Z', end: '2026-12-01T03:00:00Z',
  })
  for (const query of ['date=2026-02-30', 'month=2026-11&year=2026', 'from=2026-11-30&to=2026-11-01', 'date=2026-11-01&date=2026-11-02', 'from=2026-11-01']) {
    expect(() => parsePeriod(new URLSearchParams(query), '2026-10')).toThrow()
  }
})


it('intersects period, repository, title and action filters without hiding explicitly requested stars', () => {
  const events = [
    opening(),
    opening({ id: 'other-repo', repository: { id: 43, name: 'example/other' }, url: 'https://github.com/example/other/pull/7' }),
    opening({ id: 'star', type: 'star', resource: {}, subject: 'Add timeline' }),
    opening({ id: 'october', timestamp: '2026-11-01T02:59:59Z', localDate: '2026-10-31' }),
  ]
  expect(filterEvents(events, parseSelection(new URLSearchParams('month=2026-11&repo=example%2Fproject&q=TIMELINE&type=pr_opened'), '2026-11')).map(event => event.id)).toEqual(['repo:42:pr_opened:7'])
  expect(filterEvents(events, parseSelection(new URLSearchParams('month=2026-11'), '2026-11')).map(event => event.id)).toEqual(['other-repo', 'repo:42:pr_opened:7'])
  expect(filterEvents(events, parseSelection(new URLSearchParams('month=2026-11&type=star'), '2026-11')).map(event => event.id)).toEqual(['star'])
  expect(() => parseSelection(new URLSearchParams('type=unknown'), '2026-11')).toThrow()
  expect(() => parseSelection(new URLSearchParams('repo=a&repo=b'), '2026-11')).toThrow()
})

it('makes yesterday eligible only from 08:00 in São Paulo, including leap days', async () => {
  const { eligibleDay } = await import('../../src/timeline/calendar')
  expect(eligibleDay('2026-12-20T10:59:59Z')).toBe('2026-12-18')
  expect(eligibleDay('2026-12-20T11:00:00Z')).toBe('2026-12-19')
  expect(eligibleDay('2024-03-01T11:00:00Z')).toBe('2024-02-29')
  expect(eligibleDay('2018-11-05T10:00:00Z')).toBe('2018-11-04')
})
