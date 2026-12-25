import { computed, type Ref } from 'vue'
import { coverageForMonth, type Manifest } from '../../../src/timeline/dataset'
import { eligibleDay, parsePeriod, periodMonths, shiftDay, utcBounds, type Period } from '../../../src/timeline/calendar'
import type { Selection } from '../../../src/timeline/filters'

function publishedBounds(manifest: Manifest): Period | undefined {
  const months = manifest.months.map(entry => entry.month).sort()
  const first = months[0]
  const last = months.at(-1)
  const lower = manifest.window?.from ?? (first ? first + '-01' : undefined)
  const upper = manifest.window?.through ?? (last ? parsePeriod(new URLSearchParams({ month: last }), '').to : undefined)
  return lower && upper ? { kind: 'interval', from: lower, to: upper } : undefined
}

function clipToWindow(period: Period, window: Manifest['window']): Period | undefined {
  const from = window?.from && window.from > period.from ? window.from : period.from
  const to = window?.through && window.through < period.to ? window.through : period.to
  return from <= to ? { ...period, from, to } : undefined
}

function visiblePeriod(manifest: Manifest | undefined, selection: Selection | undefined): Period | undefined {
  if (!selection || !manifest) return undefined
  const bounds = publishedBounds(manifest)
  const period = selection.period ?? bounds
  return period ? clipToWindow(period, manifest.window) : undefined
}

function recentlyStale(manifest: Manifest, period: Period | undefined, now: number): boolean {
  const day = eligibleDay(new Date(now).toISOString())
  return (!period || (period.from <= day && period.to >= shiftDay(day, -1))) &&
    (!manifest.recentThrough || manifest.recentThrough < day)
}

function stale(manifest: Manifest | undefined, selection: Selection | undefined): boolean {
  if (!selection || !manifest) return false
  const now = Date.now()
  if (manifest.recentThrough !== undefined) return recentlyStale(manifest, selection.period, now)
  if (!manifest.lastUpdated) return false
  if (!selection.period) return now - Date.parse(manifest.lastUpdated) > 86400000
  const bounds = utcBounds(selection.period)
  return now - Date.parse(manifest.lastUpdated) > 86400000 &&
    Date.parse(bounds.start) < now && Date.parse(bounds.end) > now - 2 * 86400000
}

export function usePublishedWindow(manifest: Ref<Manifest | undefined>, selection: Ref<Selection | undefined>) {
  const selectedVisiblePeriod = computed(() => visiblePeriod(manifest.value, selection.value))
  const hiddenEarlier = computed(() => !!(manifest.value?.window?.from && selection.value && (!selection.value.period || selection.value.period.from < manifest.value.window.from)))
  const notYetEligible = computed(() => !!(manifest.value?.window && selection.value && selection.value.period && selection.value.period.to > eligibleDay(new Date().toISOString())))
  const awaitingCollection = computed(() => !!(manifest.value?.window?.through && selection.value &&
    (!selection.value.period || selection.value.period.to > manifest.value.window.through) && manifest.value.window.through < eligibleDay(new Date().toISOString())))
  const relevant = computed(() => selectedVisiblePeriod.value && manifest.value ? periodMonths(selectedVisiblePeriod.value).map(month => ({
    month, entry: manifest.value?.months.find(entry => entry.month === month),
  })) : [])
  const available = computed(() => relevant.value.flatMap(item => item.entry ? [item.entry] : []))
  const coverageState = computed(() => relevant.value.map(item => {
    const month = parsePeriod(new URLSearchParams({ month: item.month }), '')
    const from = selectedVisiblePeriod.value?.from ?? month.from
    const to = selectedVisiblePeriod.value?.to ?? month.to
    return { ...item, status: coverageForMonth(item.entry?.coverage ?? [], from > month.from ? from : month.from, to < month.to ? to : month.to) }
  }))
  const incomplete = computed(() => coverageState.value.some(item => item.status !== 'consulted') || !!manifest.value?.gaps.length)
  return {
    selectedVisiblePeriod, hiddenEarlier, notYetEligible, awaitingCollection, available, coverageState, incomplete,
    stale: computed(() => stale(manifest.value, selection.value)),
  }
}
