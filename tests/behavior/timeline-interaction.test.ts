import { expect, it } from 'vitest'

import { coverageForMonth } from '../../src/timeline/dataset'
import type { Coverage } from '../../src/timeline/dataset'

function consulted(from: string, to: string): Coverage {
  return { source: 'gharchive', from, to, status: 'consulted', reasons: [] }
}

it('distinguishes unimported, partial, and consulted days using the actual source intervals', () => {
  const first = consulted('2026-11-01', '2026-11-05')

  expect(coverageForMonth([], '2026-11-01', '2026-11-30')).toBe('unimported')
  expect(coverageForMonth([first], '2026-11-01', '2026-11-30')).toBe('partial')
  expect(coverageForMonth([first], '2026-11-02', '2026-11-04')).toBe('consulted')
  expect(
    coverageForMonth(
      [first, consulted('2026-11-06', '2026-11-30')],
      '2026-11-01',
      '2026-11-30',
    ),
  ).toBe('consulted')
  expect(
    coverageForMonth(
      [first, { ...first, status: 'deferred' }],
      '2026-11-02',
      '2026-11-04',
    ),
  ).toBe('partial')
})

it('ignores coverage intervals outside the requested window', () => {
  const before: Coverage = {
    ...consulted('2026-11-01', '2026-11-04'),
    status: 'deferred',
  }
  const after: Coverage = { ...consulted('2026-11-11', '2026-11-15'), status: 'deferred' }

  expect(coverageForMonth([before], '2026-11-05', '2026-11-10')).toBe('unimported')
  expect(coverageForMonth([after], '2026-11-05', '2026-11-10')).toBe('unimported')
  expect(
    coverageForMonth(
      [before, consulted('2026-11-05', '2026-11-10'), after],
      '2026-11-05',
      '2026-11-10',
    ),
  ).toBe('consulted')
})

it('treats single-day overlaps at exact window endpoints as consulted', () => {
  expect(
    coverageForMonth([consulted('2026-11-01', '2026-11-05')], '2026-11-05', '2026-11-05'),
  ).toBe('consulted')
  expect(
    coverageForMonth([consulted('2026-11-05', '2026-11-10')], '2026-11-05', '2026-11-05'),
  ).toBe('consulted')
})

it('evaluates unsorted consulted intervals and rejects interior or trailing gaps', () => {
  expect(
    coverageForMonth(
      [consulted('2026-11-06', '2026-11-10'), consulted('2026-11-01', '2026-11-05')],
      '2026-11-01',
      '2026-11-10',
    ),
  ).toBe('consulted')
  expect(
    coverageForMonth(
      [consulted('2026-11-01', '2026-11-05'), consulted('2026-11-07', '2026-11-10')],
      '2026-11-01',
      '2026-11-10',
    ),
  ).toBe('partial')
  expect(
    coverageForMonth([consulted('2026-11-01', '2026-11-09')], '2026-11-01', '2026-11-10'),
  ).toBe('partial')
})

it('handles nested intervals and single-day bridges without regressing coverage', () => {
  expect(
    coverageForMonth(
      [
        consulted('2026-11-01', '2026-11-10'),
        consulted('2026-11-02', '2026-11-04'),
        consulted('2026-11-11', '2026-11-15'),
      ],
      '2026-11-01',
      '2026-11-15',
    ),
  ).toBe('consulted')
  expect(
    coverageForMonth(
      [
        consulted('2026-11-01', '2026-11-05'),
        consulted('2026-11-06', '2026-11-06'),
        consulted('2026-11-07', '2026-11-10'),
      ],
      '2026-11-01',
      '2026-11-10',
    ),
  ).toBe('consulted')
})
