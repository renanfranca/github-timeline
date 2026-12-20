import { z } from 'zod'
import { civilDate, localDate } from './calendar'
import { compareEvents, daySchema, eventSchema, monthSchema, sourceSchema, timestampSchema } from './events'

export const digestSchema = z.string().regex(/^[a-f0-9]{64}$/)
export const coverageSchema = z.strictObject({
  source: sourceSchema,
  from: daySchema,
  to: daySchema,
  status: z.enum(['consulted', 'partial', 'deferred']),
  reasons: z.array(z.string().min(1).max(300)),
}).refine(coverage => coverage.from <= coverage.to, 'Reversed coverage interval')
export type Coverage = z.infer<typeof coverageSchema>

export const monthEntrySchema = z.strictObject({
  month: monthSchema,
  filename: z.string(),
  digest: digestSchema,
  count: z.number().int().nonnegative(),
  coverage: z.array(coverageSchema),
}).refine(entry => entry.filename === monthFilename(entry.month), 'Invalid monthly public path')
export type MonthEntry = z.infer<typeof monthEntrySchema>
export function monthFilename(month: string): string {
  return month.slice(0, 4) + '/' + month + '.json'
}

export const windowSchema = z.strictObject({ from: daySchema.nullable(), through: daySchema.nullable() })
  .refine(window => !window.from || !window.through || window.from <= window.through, 'Reversed display window')

export const manifestSchema = z.strictObject({
  version: z.literal(1),
  lastUpdated: timestampSchema.nullable(),
  window: windowSchema.optional(),
  recentThrough: daySchema.nullable().optional(),
  months: z.array(monthEntrySchema),
  gaps: z.array(z.string().max(300)),
}).refine(manifest => new Set(manifest.months.map(entry => entry.month)).size === manifest.months.length, 'Duplicate months')
export type Manifest = z.infer<typeof manifestSchema>
export const emptyManifest: Manifest = { version: 1, lastUpdated: null, months: [], gaps: [] }

export const monthlySchema = z.strictObject({
  version: z.literal(1),
  month: monthSchema,
  events: z.array(eventSchema),
}).superRefine((month, ctx) => {
  const ids = new Set<string>()
  for (const [index, event] of month.events.entries()) {
    if (event.localDate.slice(0, 7) !== month.month || ids.has(event.id) ||
        (index > 0 && compareEvents(month.events[index - 1], event) > 0)) {
      ctx.addIssue({ code: 'custom', message: 'Invalid month partition, ordering, or duplicate ID' })
    }
    ids.add(event.id)
  }
})
export type MonthlyData = z.infer<typeof monthlySchema>

export function serialize(value: unknown): string {
  return JSON.stringify(value, null, 2) + '\n'
}

export function latestMonth(manifest: Manifest, now = new Date().toISOString()): string {
  return manifest.months.find(month => month.count > 0)?.month ?? manifest.months[0]?.month ?? localDate(now).slice(0, 7)
}

export function coverageForMonth(records: Coverage[], from: string, to: string): 'unimported' | 'partial' | 'consulted' {
  const relevant = records.filter(record => record.from <= to && record.to >= from)
  if (!relevant.length) return 'unimported'
  if (relevant.some(record => record.status !== 'consulted')) return 'partial'
  const ordered = [...relevant].sort((a, b) => a.from.localeCompare(b.from))
  let next = from
  for (const record of ordered) {
    if (record.from > next) return 'partial'
    if (record.to >= next) next = civilDate(record.to).add({ days: 1 }).toString()
    if (next > to) return 'consulted'
  }
  return 'partial'
}
