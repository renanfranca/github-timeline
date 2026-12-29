import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { december, manifest, published } from '../fixtures/published-window'

// At this instant the latest day eligible for collection is 2026-12-19.
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

it('explains which part of the selection lies outside the published window', () => {
  const value = manifest({ window: { from: '2026-12-10', through: '2026-12-18' } })
  const notices = (query: string) => {
    const window = published(value, query)
    return [
      window.hiddenEarlier.value,
      window.notYetEligible.value,
      window.awaitingCollection.value,
    ]
  }

  expect(
    [
      '',
      'date=2026-12-10',
      'date=2026-12-09',
      'date=2026-12-18',
      'date=2026-12-19',
      'date=2026-12-20',
    ].map(notices),
  ).toEqual([
    [true, false, true],
    [false, false, false],
    [true, false, false],
    [false, false, false],
    [false, false, true],
    [false, true, true],
  ])
})

it('reports coverage for the visible part of each month and any manifest gap as incomplete', () => {
  const months = [
    december([
      {
        source: 'gharchive',
        from: '2026-12-10',
        to: '2026-12-15',
        status: 'consulted',
        reasons: [],
      },
    ]),
  ]
  const state = (query: string, gaps: string[] = []) => {
    const window = published(manifest({ months, gaps }), query)
    return [
      window.coverageState.value.map((item) => item.status),
      window.incomplete.value,
    ]
  }

  expect(state('from=2026-12-10&to=2026-12-15')).toEqual([['consulted'], false])
  expect(state('from=2026-12-09&to=2026-12-16')).toEqual([['partial'], true])
  expect(state('month=2026-10')).toEqual([['unimported'], true])
  expect(state('from=2026-12-10&to=2026-12-15', ['events-failed'])).toEqual([
    ['consulted'],
    true,
  ])
})

it('clips the visible period to the published window, keeping a single day', () => {
  const value = manifest({ window: { from: '2026-12-10', through: '2026-12-18' } })
  const visible = (query: string) => published(value, query).selectedVisiblePeriod.value

  expect(visible('from=2026-12-15&to=2026-12-20')).toEqual({
    kind: 'interval',
    from: '2026-12-15',
    to: '2026-12-18',
  })
  expect(visible('date=2026-12-18')).toEqual({
    kind: 'date',
    from: '2026-12-18',
    to: '2026-12-18',
  })
})

it('reports the coverage of each month only for its own days of a selection that spans months', () => {
  const months = [
    december([
      {
        source: 'gharchive',
        from: '2026-12-01',
        to: '2026-12-31',
        status: 'consulted',
        reasons: [],
      },
    ]),
  ]
  const state = (query: string) =>
    published(manifest({ months }), query).coverageState.value.map((item) => [
      item.month,
      item.status,
    ])

  expect(state('from=2026-11-20&to=2026-12-10')).toEqual([
    ['2026-12', 'consulted'],
    ['2026-11', 'unimported'],
  ])
  expect(state('from=2026-12-20&to=2027-01-05')).toEqual([
    ['2027-01', 'unimported'],
    ['2026-12', 'consulted'],
  ])
})
