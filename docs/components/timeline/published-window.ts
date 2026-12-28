import { Temporal } from '@js-temporal/polyfill'
import { computed, type ComputedRef, type Ref } from 'vue'

import {
  eligibleDay,
  parsePeriod,
  periodMonths,
  shiftDay,
  utcBounds,
  type Period,
} from '../../../src/timeline/calendar'
import {
  coverageForMonth,
  type Manifest,
  type MonthEntry,
} from '../../../src/timeline/dataset'
import type { Selection } from '../../../src/timeline/filters'

export type CoverageItem = {
  month: string
  entry: MonthEntry | undefined
  status: ReturnType<typeof coverageForMonth>
}

export type PublishedWindowState = {
  selectedVisiblePeriod: ComputedRef<Period | undefined>
  hiddenEarlier: ComputedRef<boolean>
  notYetEligible: ComputedRef<boolean>
  awaitingCollection: ComputedRef<boolean>
  available: ComputedRef<MonthEntry[]>
  coverageState: ComputedRef<CoverageItem[]>
  incomplete: ComputedRef<boolean>
  stale: ComputedRef<boolean>
}

const laterDay = (a: string, b: string): string => [a, b].sort()[1]
const earlierDay = (a: string, b: string): string => [a, b].sort()[0]

function monthBound(months: string[], isFirst: boolean): string {
  const month = isFirst ? months[0] : months.at(-1)
  if (!month) return ''
  return isFirst ? month + '-01' : parsePeriod(new URLSearchParams({ month })).to
}

function clipToWindow(period: Period, window: Manifest['window']): Period | undefined {
  const from = window?.from ? laterDay(period.from, window.from) : period.from
  const to = window?.through ? earlierDay(period.to, window.through) : period.to
  return from <= to ? { ...period, from, to } : undefined
}

function visiblePeriod(
  manifest: Manifest | undefined,
  selection: Selection | undefined,
): Period | undefined {
  if (!selection || !manifest) return undefined
  const months = manifest.months.map((entry) => entry.month).sort()
  const from = selection.period?.from ?? manifest.window?.from ?? monthBound(months, true)
  const to = selection.period?.to ?? manifest.window?.through ?? monthBound(months, false)
  if (!from || !to) return undefined
  return clipToWindow(
    { kind: selection.period?.kind ?? 'interval', from, to },
    manifest.window,
  )
}

function recentlyStale(
  manifest: Manifest,
  period: Period | undefined,
  now: number,
): boolean {
  const day = eligibleDay(new Date(now).toISOString())
  return (
    (!period || (period.from <= day && period.to >= shiftDay(day, -1))) &&
    (!manifest.recentThrough || manifest.recentThrough < day)
  )
}

function stale(
  manifest: Manifest | undefined,
  selection: Selection | undefined,
): boolean {
  if (!selection || !manifest) return false
  const now = Date.now()
  if (manifest.recentThrough !== undefined) {
    return recentlyStale(manifest, selection.period, now)
  }
  if (!manifest.lastUpdated) return false
  const updated = Temporal.Instant.from(manifest.lastUpdated).epochMilliseconds
  if (now - updated <= 86400000) return false
  if (!selection.period) return true
  const bounds = utcBounds(selection.period)
  return Date.parse(bounds.start) < now && Date.parse(bounds.end) > now - 2 * 86400000
}

function noticeFlags(
  manifest: Manifest | undefined,
  selection: Selection | undefined,
): { hiddenEarlier: boolean; notYetEligible: boolean; awaitingCollection: boolean } {
  const from = manifest?.window?.from
  const through = manifest?.window?.through
  const eligible = eligibleDay(new Date().toISOString())
  return {
    hiddenEarlier: Boolean(
      from && selection && (!selection.period || selection.period.from < from),
    ),
    notYetEligible: Boolean(
      manifest?.window && selection?.period && selection.period.to > eligible,
    ),
    awaitingCollection: Boolean(
      through &&
      selection &&
      (!selection.period || selection.period.to > through) &&
      through < eligible,
    ),
  }
}

function monthCoverageItem(
  item: { month: string; entry: MonthEntry | undefined },
  period: Period,
): CoverageItem {
  const month = parsePeriod(new URLSearchParams({ month: item.month }))
  const from = laterDay(period.from, month.from)
  const to = earlierDay(period.to, month.to)
  const status = item.entry
    ? coverageForMonth(item.entry.coverage, from, to)
    : 'unimported'
  return { ...item, status }
}

function visibleCoverage(
  period: Period | undefined,
  current: Manifest | undefined,
): CoverageItem[] {
  if (!period || !current) return []
  return periodMonths(period).map((month) => {
    const entry = current.months.find((item) => item.month === month)
    return monthCoverageItem({ month, entry }, period)
  })
}

export function usePublishedWindow(
  manifest: Ref<Manifest | undefined>,
  selection: Ref<Selection | undefined>,
): PublishedWindowState {
  const selectedVisiblePeriod = computed(() =>
    visiblePeriod(manifest.value, selection.value),
  )
  const coverageState = computed(() =>
    visibleCoverage(selectedVisiblePeriod.value, manifest.value),
  )
  const available = computed(() =>
    coverageState.value.flatMap((i) => (i.entry ? [i.entry] : [])),
  )
  const incomplete = computed(
    () =>
      coverageState.value.some((i) => i.status !== 'consulted') ||
      Boolean(manifest.value?.gaps.length),
  )
  const notices = computed(() => noticeFlags(manifest.value, selection.value))
  return {
    selectedVisiblePeriod,
    hiddenEarlier: computed(() => notices.value.hiddenEarlier),
    notYetEligible: computed(() => notices.value.notYetEligible),
    awaitingCollection: computed(() => notices.value.awaitingCollection),
    available,
    coverageState,
    incomplete,
    stale: computed(() => stale(manifest.value, selection.value)),
  }
}
