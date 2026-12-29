import { computed, type ComputedRef, type Ref } from 'vue'

import { parsePeriod, periodMonths, type Period } from '../../../src/timeline/calendar'
import {
  coverageForMonth,
  type Manifest,
  type MonthEntry,
} from '../../../src/timeline/dataset'
import type { Selection } from '../../../src/timeline/filters'

import { isStale, noticeFlags } from './publication-notices'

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

const noWindow: Partial<NonNullable<Manifest['window']>> = {}

function clipToWindow(period: Period, window: Manifest['window']): Period | undefined {
  const { from: first, through: last } = window ?? noWindow
  const from = first ? laterDay(period.from, first) : period.from
  const to = last ? earlierDay(period.to, last) : period.to
  return from <= to ? { ...period, from, to } : undefined
}

function publishedPeriod({ months, window }: Manifest): Period {
  const { from, through } = window ?? noWindow
  const names = months.map((entry) => entry.month).sort()
  return {
    kind: 'interval',
    from: from ?? monthBound(names, true),
    to: through ?? monthBound(names, false),
  }
}

function visiblePeriod(
  manifest: Manifest | undefined,
  selection: Selection | undefined,
): Period | undefined {
  if (!selection || !manifest) return undefined
  const period = selection.period ?? publishedPeriod(manifest)
  const isBounded = [period.from, period.to].every(Boolean)
  return isBounded ? clipToWindow(period, manifest.window) : undefined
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
  const period = computed(() => visiblePeriod(manifest.value, selection.value))
  const coverage = computed(() => visibleCoverage(period.value, manifest.value))
  const notices = computed(() => noticeFlags(manifest.value, selection.value))
  return {
    selectedVisiblePeriod: period,
    hiddenEarlier: computed(() => notices.value.hiddenEarlier),
    notYetEligible: computed(() => notices.value.notYetEligible),
    awaitingCollection: computed(() => notices.value.awaitingCollection),
    available: computed(() => coverage.value.flatMap((i) => (i.entry ? [i.entry] : []))),
    coverageState: coverage,
    incomplete: computed(
      () =>
        coverage.value.some((i) => i.status !== 'consulted') ||
        Boolean(manifest.value?.gaps.length),
    ),
    stale: computed(() => isStale(manifest.value, selection.value)),
  }
}
