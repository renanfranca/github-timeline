import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { usePublishedWindow } from '../../docs/components/timeline/published-window'
import { parseSelection } from '../../src/timeline/filters'
import { december, manifest, published } from '../fixtures/published-window'

// At this instant the latest day eligible for collection is 2026-12-19.
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

it('marks the published data stale until it reaches the latest eligible day', () => {
  const staleFor = (recentThrough: string | null) =>
    published(manifest({ recentThrough })).stale.value

  expect([staleFor('2026-12-18'), staleFor('2026-12-19'), staleFor(null)]).toEqual([
    true,
    false,
    true,
  ])
})

it('marks the published data stale only for a selected period that reaches the recent days', () => {
  const staleFor = (date: string) =>
    published(manifest({ recentThrough: '2026-12-10' }), 'date=' + date).stale.value

  expect([
    staleFor('2026-12-18'),
    staleFor('2026-12-17'),
    staleFor('2026-12-20'),
  ]).toEqual([true, false, false])
})

it('falls back to the last update when recent collection is not recorded', () => {
  const staleFor = (lastUpdated: string | null) =>
    published(manifest({ lastUpdated })).stale.value

  expect([
    staleFor('2026-12-19T11:59:59Z'),
    staleFor('2026-12-19T12:00:00Z'),
    staleFor(null),
  ]).toEqual([true, false, false])
})

it('falls back to the last update only for a selected period that reaches the recent days', () => {
  const staleFor = (month: string) =>
    published(manifest({ lastUpdated: '2026-12-10T12:00:00Z' }), 'month=' + month).stale
      .value

  expect([staleFor('2026-10'), staleFor('2026-12')]).toEqual([false, true])
})

it('shows nothing for a selected period entirely before the published window', () => {
  const value = manifest({
    window: { from: '2026-12-10', through: '2026-12-19' },
    months: [december([])],
  })

  const window = published(value, 'date=2026-12-01')

  expect(window.selectedVisiblePeriod.value).toBeUndefined()
  expect(window.available.value).toEqual([])
  expect(window.coverageState.value).toEqual([])
  expect(window.hiddenEarlier.value).toBe(true)
})

it('marks the latest eligible day stale while its collection is pending', () => {
  expect(
    published(manifest({ recentThrough: '2026-12-10' }), 'date=2026-12-19').stale.value,
  ).toBe(true)
})

it('reports nothing stale before the data and the selection are known', () => {
  const selection = parseSelection(new URLSearchParams())

  expect(usePublishedWindow(ref(undefined), ref(selection)).stale.value).toBe(false)
  expect(
    usePublishedWindow(ref(manifest({ recentThrough: '2026-12-10' })), ref(undefined))
      .stale.value,
  ).toBe(false)
})

it('falls back to the last update for a period only when the update is over a day old and the period is current', () => {
  const staleFor = (lastUpdated: string, month: string) =>
    published(manifest({ lastUpdated }), 'month=' + month).stale.value

  expect(staleFor('2026-12-20T00:00:00Z', '2026-12')).toBe(false)
  expect(staleFor('2026-12-19T12:00:00Z', '2026-12')).toBe(false)
  expect(staleFor('2026-12-10T12:00:00Z', '2027-01')).toBe(false)
})

it('warns about days not yet eligible only when the data has a published window', () => {
  expect(published(manifest(), 'date=2026-12-20').notYetEligible.value).toBe(false)
})

it('awaits no collection once the window reaches the latest eligible day', () => {
  expect(
    published(manifest({ window: { from: '2026-12-10', through: '2026-12-19' } }))
      .awaitingCollection.value,
  ).toBe(false)
})

it('hides and awaits nothing when the published window has no limits', () => {
  const window = published(manifest({ window: { from: null, through: null } }))

  expect(window.hiddenEarlier.value).toBe(false)
  expect(window.awaitingCollection.value).toBe(false)
})
