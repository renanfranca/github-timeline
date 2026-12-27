import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { usePublishedWindow } from '../../docs/components/timeline/published-window'
import type { Manifest } from '../../src/timeline/dataset'
import { parseSelection } from '../../src/timeline/filters'

// At this instant the latest day eligible for collection is 2026-12-19.
function installClock(): void {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })
}

installClock()

function viewOf(overrides: Partial<Manifest> = {}, query = '') {
  const value: Manifest = {
    version: 2,
    lastUpdated: null,
    months: [],
    gaps: [],
    repositories: null,
    ...overrides,
  }
  return usePublishedWindow(ref(value), ref(parseSelection(new URLSearchParams(query))))
}

function entryFor(month: string) {
  return {
    month,
    filename: `${month.slice(0, 4)}/${month}.json`,
    digest: '0'.repeat(64),
    count: 1,
    coverage: [],
  }
}

it('derives the full span from unsorted months when no window or period is given', () => {
  const window = viewOf({ months: [entryFor('2026-12'), entryFor('2026-10')] })

  expect(window.selectedVisiblePeriod.value).toEqual({
    kind: 'interval',
    from: '2026-10-01',
    to: '2026-12-31',
  })
  expect(window.available.value.map((entry) => entry.month)).toEqual([
    '2026-12',
    '2026-10',
  ])
})

it('returns an empty view when neither a published window nor months exist', () => {
  const window = viewOf()

  expect(window.selectedVisiblePeriod.value).toBeUndefined()
  expect(window.available.value).toEqual([])
  expect(window.coverageState.value).toEqual([])
  expect(window.incomplete.value).toBe(false)
})

it('uses the published window when no months have been imported yet', () => {
  const window = viewOf({ window: { from: '2026-12-05', through: '2026-12-15' } })

  expect(window.selectedVisiblePeriod.value).toEqual({
    kind: 'interval',
    from: '2026-12-05',
    to: '2026-12-15',
  })
  expect(window.available.value).toEqual([])
  expect(
    viewOf({ window: { from: '2026-12-05', through: null } }).selectedVisiblePeriod.value,
  ).toBeUndefined()
  expect(
    viewOf({ window: { from: null, through: '2026-12-15' } }).selectedVisiblePeriod.value,
  ).toBeUndefined()
})

it('hides selections entirely after the published window and keeps exact boundaries', () => {
  const overrides = { window: { from: '2026-12-10', through: '2026-12-19' } }

  expect(viewOf(overrides, 'date=2026-12-25').selectedVisiblePeriod.value).toBeUndefined()
  expect(viewOf(overrides, 'date=2026-12-10').selectedVisiblePeriod.value).toEqual({
    kind: 'date',
    from: '2026-12-10',
    to: '2026-12-10',
  })
  expect(viewOf(overrides, 'date=2026-12-19').selectedVisiblePeriod.value).toEqual({
    kind: 'date',
    from: '2026-12-19',
    to: '2026-12-19',
  })
  expect(
    viewOf(overrides, 'from=2026-12-01&to=2026-12-25').selectedVisiblePeriod.value,
  ).toEqual({
    kind: 'interval',
    from: '2026-12-10',
    to: '2026-12-19',
  })
})

it('checks exact window notice guards when manifest or selection is absent', () => {
  const selection = parseSelection(new URLSearchParams('date=2026-12-20'))
  const empty = usePublishedWindow(ref(undefined), ref(selection))
  const noSelection = usePublishedWindow(
    ref({
      version: 2,
      lastUpdated: null,
      months: [],
      gaps: [],
      repositories: null,
      window: { from: '2026-12-10', through: '2026-12-18' },
    }),
    ref(undefined),
  )

  expect([
    empty.hiddenEarlier.value,
    empty.notYetEligible.value,
    empty.awaitingCollection.value,
  ]).toEqual([false, false, false])
  expect([
    noSelection.hiddenEarlier.value,
    noSelection.notYetEligible.value,
    noSelection.awaitingCollection.value,
  ]).toEqual([false, false, false])
})

it('treats recentThrough after the eligible day as fresh and checks lastUpdated boundaries', () => {
  expect(viewOf({ recentThrough: '2026-12-20' }).stale.value).toBe(false)
  expect(
    viewOf({ lastUpdated: '2026-12-18T00:00:00Z' }, 'date=2026-12-17').stale.value,
  ).toBe(false)
  expect(
    viewOf({ lastUpdated: '2026-12-18T00:00:00Z' }, 'date=2026-12-18').stale.value,
  ).toBe(true)
  expect(
    viewOf({ lastUpdated: '2026-12-18T00:00:00Z' }, 'date=2026-12-20').stale.value,
  ).toBe(true)
  expect(
    viewOf({ lastUpdated: '2026-12-18T00:00:00Z' }, 'date=2026-12-21').stale.value,
  ).toBe(false)
})

it('treats exact America/Sao_Paulo midnight boundaries as outside the stale range', () => {
  vi.setSystemTime(new Date('2026-12-20T03:00:00Z'))
  const staleFor = (date: string) =>
    viewOf({ lastUpdated: '2026-12-18T00:00:00Z' }, 'date=' + date).stale.value

  expect(staleFor('2026-12-17')).toBe(false)
  expect(staleFor('2026-12-18')).toBe(true)
  expect(staleFor('2026-12-19')).toBe(true)
  expect(staleFor('2026-12-20')).toBe(false)
})
