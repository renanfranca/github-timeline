import { z } from 'zod'

import { civilDate, shiftDay } from '../../src/timeline/calendar'
import { daySchema, sourceSchema } from '../../src/timeline/events'
import type { Source } from '../../src/timeline/events'

export const dayRangeSchema = z
  .strictObject({ from: daySchema, to: daySchema })
  .refine((range) => range.from <= range.to, 'Reversed settled interval')
export type DayRange = z.infer<typeof dayRangeSchema>
export const settledSchema = z.partialRecord(sourceSchema, z.array(dayRangeSchema))
export type Settled = z.infer<typeof settledSchema>

const firstPublicDay = '2013-11-22'

export const earlierDay = (first: string, second: string): string =>
  [first, second].sort()[0]
export const laterDay = (first: string, second: string): string =>
  [first, second].sort()[1]

// Gives a reversed range when the two do not meet.
export function clipRange({ from, to }: DayRange, limits: DayRange): DayRange {
  return { from: laterDay(from, limits.from), to: earlierDay(to, limits.to) }
}

const byStart = (first: DayRange, second: DayRange): number =>
  first.from.localeCompare(second.from)

export function unionRanges(ranges: DayRange[]): DayRange[] {
  const merged: DayRange[] = []
  for (const range of [...ranges].sort(byStart)) {
    const last = merged.at(-1)
    if (last && range.from <= shiftDay(last.to, 1)) last.to = laterDay(last.to, range.to)
    else merged.push({ ...range })
  }
  return merged
}

export function missingRanges(range: DayRange, settled: DayRange[] = []): DayRange[] {
  const missing: DayRange[] = []
  const outside = (item: DayRange): boolean =>
    item.to < range.from || item.from > range.to
  const overlapping = unionRanges(settled).filter((item) => !outside(item))
  let cursor = range.from
  for (const item of overlapping) {
    if (item.from > cursor) missing.push({ from: cursor, to: shiftDay(item.from, -1) })
    cursor = shiftDay(item.to, 1)
  }
  if (cursor <= range.to) missing.push({ from: cursor, to: range.to })
  return missing
}

export function pendingSlice(
  range: DayRange,
  settled: DayRange[] | undefined,
  newest = false,
): DayRange | undefined {
  const next = missingRanges(range, settled).at(newest ? -1 : 0)
  if (!next) return undefined
  if (newest) {
    const monthStart = civilDate(next.to).with({ day: 1 })
    return { from: laterDay(next.from, monthStart.toString()), to: next.to }
  }
  const monthEnd = civilDate(next.from)
    .with({ day: 1 })
    .add({ months: 1 })
    .subtract({ days: 1 })
  return { from: next.from, to: earlierDay(next.to, monthEnd.toString()) }
}

export function consultationThrough(
  from: string,
  through: string,
  settled: Settled,
): string | null {
  const sources: Source[] = ['rest-events', 'rest-search']
  const gaps = sources
    .flatMap((source) => missingRanges({ from, to: through }, settled[source]))
    .sort(byStart)
  const end = gaps.length ? shiftDay(gaps[0].from, -1) : through
  return end >= from ? end : null
}

function validateHistoryStart(from: string, through: string): void {
  try {
    civilDate(from)
  } catch {
    throw new Error('TIMELINE_HISTORY_FROM must be a valid YYYY-MM-DD date')
  }
  if (from < firstPublicDay || from > through) {
    throw new Error(
      `TIMELINE_HISTORY_FROM must be between ${firstPublicDay} and the latest eligible day`,
    )
  }
}

function isEnabled(value: string | undefined): boolean {
  if (value && value !== 'true' && value !== 'false') {
    throw new Error('TIMELINE_HISTORY_ENABLED must be true or false')
  }
  return value === 'true'
}

export function historyConfig(
  value: string | undefined,
  from: string | undefined,
  through: string,
): { enabled: boolean; from: string | null } {
  const enabled = isEnabled(value)
  if (from) {
    validateHistoryStart(from, through)
    return { enabled, from }
  }
  if (enabled)
    throw new Error('TIMELINE_HISTORY_FROM is required when history is enabled')
  return { enabled, from: null }
}
