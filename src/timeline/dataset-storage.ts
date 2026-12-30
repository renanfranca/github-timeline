import { z } from 'zod'

import { civilDate } from './calendar'
import {
  compareEvents,
  daySchema,
  eventSchema,
  monthSchema,
  sourceSchema,
  timestampSchema,
  type TimelineEvent,
} from './events'

export const digestSchema = z.string().regex(/^[a-f0-9]{64}$/)

export const coverageSchema = z
  .strictObject({
    source: sourceSchema,
    from: daySchema,
    to: daySchema,
    status: z.enum(['consulted', 'partial', 'deferred']),
    reasons: z.array(z.string().min(1).max(300)),
  })
  .refine((coverage) => coverage.from <= coverage.to, 'Reversed coverage interval')
export type Coverage = z.infer<typeof coverageSchema>

export function monthFilename(month: string): string {
  return month.slice(0, 4) + '/' + month + '.json'
}

export const monthEntrySchema = z
  .strictObject({
    month: monthSchema,
    filename: z.string(),
    digest: digestSchema,
    count: z.number().int().nonnegative(),
    coverage: z.array(coverageSchema),
  })
  .refine(
    (entry) => entry.filename === monthFilename(entry.month),
    'Invalid monthly public path',
  )
export type StorageMonthEntry = z.infer<typeof monthEntrySchema>

export const windowSchema = z
  .strictObject({ from: daySchema.nullable(), through: daySchema.nullable() })
  .refine(
    (window) => !window.from || !window.through || window.from <= window.through,
    'Reversed display window',
  )

// Canonical storage keeps the version 1 base; the public projection uses version 2.
export const storageManifestBase = z
  .strictObject({
    version: z.literal(1),
    lastUpdated: timestampSchema.nullable(),
    window: windowSchema.optional(),
    recentThrough: daySchema.nullable().optional(),
    months: z.array(monthEntrySchema),
    gaps: z.array(z.string().max(300)),
  })
  .refine(
    (manifest) =>
      new Set(manifest.months.map((entry) => entry.month)).size ===
      manifest.months.length,
    'Duplicate months',
  )
export type StorageManifestBase = z.infer<typeof storageManifestBase>
export const emptyManifest: StorageManifestBase = {
  version: 1,
  lastUpdated: null,
  months: [],
  gaps: [],
}

function comesBefore(event: TimelineEvent, previous: TimelineEvent): boolean {
  return [previous, event].sort(compareEvents)[0] === event
}

function isMisplaced(
  events: TimelineEvent[],
  index: number,
  month: string,
  earlierIds: Set<string>,
): boolean {
  const event = events[index]
  return (
    event.localDate.slice(0, 7) !== month ||
    earlierIds.has(event.id) ||
    (index > 0 && comesBefore(event, events[index - 1]))
  )
}

export function partition(
  events: TimelineEvent[],
  month: string,
  ctx: z.RefinementCtx,
): void {
  const ids = new Set<string>()
  for (const [index, event] of events.entries()) {
    if (isMisplaced(events, index, month, ids)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Invalid month partition, ordering, or duplicate ID',
      })
    }
    ids.add(event.id)
  }
}

export const monthlySchema = z
  .strictObject({
    version: z.literal(1),
    month: monthSchema,
    events: z.array(eventSchema),
  })
  .superRefine((month, ctx) => partition(month.events, month.month, ctx))
export type MonthlyData = z.infer<typeof monthlySchema>

export function serialize(value: unknown): string {
  return JSON.stringify(value, null, 2) + '\n'
}

function coversEveryDay(records: Coverage[], from: string, to: string): boolean {
  const ordered = [...records].sort((a, b) => a.from.localeCompare(b.from))
  let next = from
  for (const record of ordered) {
    if (record.from > next) return false
    if (record.to >= next) next = civilDate(record.to).add({ days: 1 }).toString()
    if (next > to) return true
  }
  return false
}

export function coverageForMonth(
  records: Coverage[],
  from: string,
  to: string,
): 'unimported' | 'partial' | 'consulted' {
  const relevant = records.filter((record) => record.from <= to && record.to >= from)
  if (!relevant.length) return 'unimported'
  if (relevant.some((record) => record.status !== 'consulted')) return 'partial'
  return coversEveryDay(relevant, from, to) ? 'consulted' : 'partial'
}
