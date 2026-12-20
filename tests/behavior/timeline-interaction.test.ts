import { expect, it } from 'vitest'
import { coverageForMonth } from '../../src/timeline/dataset'
import type { Coverage } from '../../src/timeline/dataset'

it('distinguishes unimported, partial, and consulted days using the actual source intervals', () => {
  const first: Coverage = { source: 'gharchive', from: '2026-11-01', to: '2026-11-05', status: 'consulted', reasons: [] }
  expect(coverageForMonth([], '2026-11-01', '2026-11-30')).toBe('unimported')
  expect(coverageForMonth([first], '2026-11-01', '2026-11-30')).toBe('partial')
  expect(coverageForMonth([first], '2026-11-02', '2026-11-04')).toBe('consulted')
  expect(coverageForMonth([first, { ...first, from: '2026-11-06', to: '2026-11-30' }], '2026-11-01', '2026-11-30')).toBe('consulted')
  expect(coverageForMonth([first, { ...first, status: 'deferred' }], '2026-11-02', '2026-11-04')).toBe('partial')
})
