import { expect, it } from 'vitest'

import { historyConfig } from '../../scripts/timeline/day-progress'

it.each([
  [undefined, undefined, { enabled: false, from: null }],
  ['', '', { enabled: false, from: null }],
  ['false', '2020-01-15', { enabled: false, from: '2020-01-15' }],
  ['true', '2013-11-22', { enabled: true, from: '2013-11-22' }],
  ['true', '2026-12-10', { enabled: true, from: '2026-12-10' }],
])('reads history settings enabled=%s from=%s', (enabled, from, expected) => {
  expect(historyConfig(enabled, from, '2026-12-10')).toEqual(expected)
})

it.each([
  ['yes', '', 'TIMELINE_HISTORY_ENABLED must be true or false'],
  ['true', '', 'TIMELINE_HISTORY_FROM is required when history is enabled'],
  ['false', '2026-02-30', 'TIMELINE_HISTORY_FROM must be a valid YYYY-MM-DD date'],
  [
    'false',
    '2013-11-21',
    'TIMELINE_HISTORY_FROM must be between 2013-11-22 and the latest eligible day',
  ],
  [
    'false',
    '2026-12-11',
    'TIMELINE_HISTORY_FROM must be between 2013-11-22 and the latest eligible day',
  ],
])('refuses history settings enabled=%s from=%s', (enabled, from, message) => {
  expect(() => historyConfig(enabled, from, '2026-12-10')).toThrow(new Error(message))
})
