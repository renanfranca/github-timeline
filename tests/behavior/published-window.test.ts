import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { Manifest } from '../../src/timeline/dataset'
import { parseSelection } from '../../src/timeline/filters'
import { usePublishedWindow } from '../../docs/components/timeline/published-window'

// At this instant the latest day eligible for collection is 2026-12-19.
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
})
afterEach(() => { vi.useRealTimers() })

const manifest = (overrides: Partial<Manifest> = {}): Manifest => ({ version: 2, lastUpdated: null, months: [], gaps: [], repositories: null, ...overrides })
const published = (value: Manifest, query = '') => usePublishedWindow(ref(value), ref(parseSelection(new URLSearchParams(query))))
const december = (coverage: Manifest['months'][number]['coverage']) => ({
  month: '2026-12', filename: '2026/2026-12.json', digest: '0'.repeat(64), count: 1, coverage,
})

it('marks the published data stale until it reaches the latest eligible day', () => {
  const staleFor = (recentThrough: string | null) => published(manifest({ recentThrough })).stale.value

  expect([staleFor('2026-12-18'), staleFor('2026-12-19'), staleFor(null)]).toEqual([true, false, true])
})

it('marks the published data stale only for a selected period that reaches the recent days', () => {
  const staleFor = (date: string) => published(manifest({ recentThrough: '2026-12-10' }), 'date=' + date).stale.value

  expect([staleFor('2026-12-18'), staleFor('2026-12-17'), staleFor('2026-12-20')]).toEqual([true, false, false])
})

it('falls back to the last update when recent collection is not recorded', () => {
  const staleFor = (lastUpdated: string | null) => published(manifest({ lastUpdated })).stale.value

  expect([staleFor('2026-12-19T11:59:59Z'), staleFor('2026-12-19T12:00:00Z'), staleFor(null)]).toEqual([true, false, false])
})

it('falls back to the last update only for a selected period that reaches the recent days', () => {
  const staleFor = (month: string) => published(manifest({ lastUpdated: '2026-12-10T12:00:00Z' }), 'month=' + month).stale.value

  expect([staleFor('2026-10'), staleFor('2026-12')]).toEqual([false, true])
})

it('shows nothing for a selected period entirely before the published window', () => {
  const value = manifest({ window: { from: '2026-12-10', through: '2026-12-19' }, months: [december([])] })

  const window = published(value, 'date=2026-12-01')

  expect(window.selectedVisiblePeriod.value).toBeUndefined()
  expect(window.available.value).toEqual([])
  expect(window.coverageState.value).toEqual([])
  expect(window.hiddenEarlier.value).toBe(true)
})

it('explains which part of the selection lies outside the published window', () => {
  const value = manifest({ window: { from: '2026-12-10', through: '2026-12-18' } })
  const notices = (query: string) => {
    const window = published(value, query)
    return [window.hiddenEarlier.value, window.notYetEligible.value, window.awaitingCollection.value]
  }

  expect(['', 'date=2026-12-10', 'date=2026-12-09', 'date=2026-12-18', 'date=2026-12-19', 'date=2026-12-20'].map(notices)).toEqual([
    [true, false, true],
    [false, false, false],
    [true, false, false],
    [false, false, false],
    [false, false, true],
    [false, true, true],
  ])
})

it('reports coverage for the visible part of each month and any manifest gap as incomplete', () => {
  const months = [december([{ source: 'gharchive', from: '2026-12-10', to: '2026-12-15', status: 'consulted', reasons: [] }])]
  const state = (query: string, gaps: string[] = []) => {
    const window = published(manifest({ months, gaps }), query)
    return [window.coverageState.value.map(item => item.status), window.incomplete.value]
  }

  expect(state('from=2026-12-10&to=2026-12-15')).toEqual([['consulted'], false])
  expect(state('from=2026-12-09&to=2026-12-16')).toEqual([['partial'], true])
  expect(state('month=2026-10')).toEqual([['unimported'], true])
  expect(state('from=2026-12-10&to=2026-12-15', ['events-failed'])).toEqual([['consulted'], true])
})

it('clips the visible period to the published window, keeping a single day', () => {
  const value = manifest({ window: { from: '2026-12-10', through: '2026-12-18' } })
  const visible = (query: string) => published(value, query).selectedVisiblePeriod.value

  expect(visible('from=2026-12-15&to=2026-12-20')).toEqual({ kind: 'interval', from: '2026-12-15', to: '2026-12-18' })
  expect(visible('date=2026-12-18')).toEqual({ kind: 'date', from: '2026-12-18', to: '2026-12-18' })
})

it('marks the latest eligible day stale while its collection is pending', () => {
  expect(published(manifest({ recentThrough: '2026-12-10' }), 'date=2026-12-19').stale.value).toBe(true)
})

it('reports nothing stale before the data and the selection are known', () => {
  const selection = parseSelection(new URLSearchParams())

  expect(usePublishedWindow(ref(undefined), ref(selection)).stale.value).toBe(false)
  expect(usePublishedWindow(ref(manifest({ recentThrough: '2026-12-10' })), ref(undefined)).stale.value).toBe(false)
})

it('falls back to the last update for a period only when the update is over a day old and the period is current', () => {
  const staleFor = (lastUpdated: string, month: string) => published(manifest({ lastUpdated }), 'month=' + month).stale.value

  expect(staleFor('2026-12-20T00:00:00Z', '2026-12')).toBe(false)
  expect(staleFor('2026-12-19T12:00:00Z', '2026-12')).toBe(false)
  expect(staleFor('2026-12-10T12:00:00Z', '2027-01')).toBe(false)
})

it('warns about days not yet eligible only when the data has a published window', () => {
  expect(published(manifest(), 'date=2026-12-20').notYetEligible.value).toBe(false)
})

it('awaits no collection once the window reaches the latest eligible day', () => {
  expect(published(manifest({ window: { from: '2026-12-10', through: '2026-12-19' } })).awaitingCollection.value).toBe(false)
})

it('reports the coverage of each month only for its own days of a selection that spans months', () => {
  const months = [december([{ source: 'gharchive', from: '2026-12-01', to: '2026-12-31', status: 'consulted', reasons: [] }])]
  const state = (query: string) => published(manifest({ months }), query).coverageState.value.map(item => [item.month, item.status])

  expect(state('from=2026-11-20&to=2026-12-10')).toEqual([['2026-12', 'consulted'], ['2026-11', 'unimported']])
  expect(state('from=2026-12-20&to=2027-01-05')).toEqual([['2027-01', 'unimported'], ['2026-12', 'consulted']])
})
