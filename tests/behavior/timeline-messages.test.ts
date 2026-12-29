import { expect, it } from 'vitest'

import {
  activityGroups,
  civilDate,
  coverageReason,
  formatCount,
  messages,
  sourceLabel,
} from '../../docs/components/timeline/messages'

it('translates known coverage reasons and falls back for unknown ones in both locales', () => {
  expect(coverageReason('events-retention-limit', 'en')).toBe(
    'Events covers at most 30 days.',
  )
  expect(coverageReason('events-retention-limit', 'pt')).toBe('Events cobre até 30 dias.')
  expect(coverageReason('future-reason', 'en')).toBe('Additional recorded limitation.')
  expect(coverageReason('future-reason', 'pt')).toBe('Limitação adicional registrada.')
})

it('formats known source names and preserves unknown identifiers', () => {
  expect(sourceLabel('rest-events')).toBe('REST Events')
  expect(sourceLabel('rest-search')).toBe('REST Search')
  expect(sourceLabel('gharchive')).toBe('GH Archive')
  expect(sourceLabel('custom-import')).toBe('custom-import')
})

it('formats civil dates in America/Sao_Paulo for both locales', () => {
  const lateUtcInstant = '2026-12-20T01:30:00Z'

  expect(civilDate(lateUtcInstant, 'en')).toBe('Dec 19, 2026')
  expect(civilDate(lateUtcInstant, 'pt')).toBe('19 de dez. de 2026')
})

it('formats counts using locale separators', () => {
  expect(formatCount(1234, 'en')).toBe('1,234')
  expect(formatCount(1234, 'pt')).toBe('1.234')
})

it('groups the activity filters in a stable order', () => {
  const groups = activityGroups.flat()
  expect(activityGroups).toHaveLength(2)
  expect(groups.map((group) => group.id)).toEqual([
    'overview',
    'pullRequests',
    'reviews',
    'issues',
    'commits',
    'refs',
    'social',
  ])
})

it.each(['en', 'pt'] as const)('names every group and activity in %s', (locale) => {
  const { groups, activity } = messages[locale]
  const names = activityGroups
    .flat()
    .flatMap(({ id, values }) => [groups[id], ...values.map((value) => activity[value])])

  expect(names.length).toBeGreaterThan(activityGroups.flat().length)
  expect(names.filter((name) => !name)).toEqual([])
})
