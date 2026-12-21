import { z } from 'zod'
import { civilDate, shiftDay } from '../../src/timeline/calendar'
import { daySchema, sourceSchema } from '../../src/timeline/events'
import type { Source } from '../../src/timeline/events'

export const dayRangeSchema = z.strictObject({ from: daySchema, to: daySchema })
  .refine(range => range.from <= range.to, 'Reversed settled interval')
export type DayRange = z.infer<typeof dayRangeSchema>
export const settledSchema = z.partialRecord(sourceSchema, z.array(dayRangeSchema))
export type Settled = z.infer<typeof settledSchema>

export function unionRanges(ranges: DayRange[]): DayRange[] {
  const merged: DayRange[] = []
  for (const range of [...ranges].sort((a, b) => a.from.localeCompare(b.from))) {
    const last = merged.at(-1)
    if (last && range.from <= shiftDay(last.to, 1)) {
      last.to = last.to > range.to ? last.to : range.to
    } else merged.push({ ...range })
  }
  return merged
}

export function missingRanges(range: DayRange, settled: DayRange[] = []): DayRange[] {
  const missing: DayRange[] = []
  let cursor = range.from
  for (const item of unionRanges(settled)) {
    if (item.to < cursor || item.from > range.to) continue
    if (item.from > cursor) missing.push({ from: cursor, to: shiftDay(item.from, -1) })
    cursor = shiftDay(item.to, 1)
    if (cursor > range.to) break
  }
  if (cursor <= range.to) missing.push({ from: cursor, to: range.to })
  return missing
}

export function pendingSlice(range: DayRange, settled: DayRange[] | undefined, newest = false): DayRange | undefined {
  if (range.from > range.to) return
  const missing = missingRanges(range, settled)
  const next = newest ? missing.at(-1) : missing[0]
  if (!next) return
  if (newest) {
    const monthStart = civilDate(next.to).with({ day: 1 }).toString()
    return { from: next.from > monthStart ? next.from : monthStart, to: next.to }
  }
  const monthEnd = civilDate(next.from).with({ day: 1 }).add({ months: 1 }).subtract({ days: 1 }).toString()
  return { from: next.from, to: next.to < monthEnd ? next.to : monthEnd }
}

export function consultationThrough(from: string, through: string, settled: Settled): string | null {
  const sources: Source[] = ['rest-events', 'rest-search']
  const gaps = sources.flatMap(source => missingRanges({ from, to: through }, settled[source]))
    .sort((a, b) => a.from.localeCompare(b.from))
  const end = gaps.length ? shiftDay(gaps[0].from, -1) : through
  return end >= from ? end : null
}

export function historyConfig(enabled: string | undefined, from: string | undefined, through: string) {
  if (enabled && enabled !== 'true' && enabled !== 'false') throw new Error('TIMELINE_HISTORY_ENABLED must be true or false')
  const active = enabled === 'true'
  if (active && !from) throw new Error('TIMELINE_HISTORY_FROM is required when history is enabled')
  if (from) {
    try { civilDate(from) } catch { throw new Error('TIMELINE_HISTORY_FROM must be a valid YYYY-MM-DD date') }
    if (from < '2013-11-22' || from > through) throw new Error('TIMELINE_HISTORY_FROM must be between 2013-11-22 and the latest eligible day')
  }
  return { enabled: active, from: from || null }
}
