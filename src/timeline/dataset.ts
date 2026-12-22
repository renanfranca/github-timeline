import { z } from 'zod'
import { civilDate, localDate } from './calendar'
import { compareEvents, compareText, daySchema, eventSchema, monthSchema, repositorySchema, sourceSchema, timestampSchema, type TimelineEvent } from './events'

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
export type StorageMonthEntry = z.infer<typeof monthEntrySchema>
export function monthFilename(month: string): string {
  return month.slice(0, 4) + '/' + month + '.json'
}

export const windowSchema = z.strictObject({ from: daySchema.nullable(), through: daySchema.nullable() })
  .refine(window => !window.from || !window.through || window.from <= window.through, 'Reversed display window')

// Canonical storage keeps the version 1 base; the public projection uses version 2.
export const storageManifestBase = z.strictObject({
  version: z.literal(1),
  lastUpdated: timestampSchema.nullable(),
  window: windowSchema.optional(),
  recentThrough: daySchema.nullable().optional(),
  months: z.array(monthEntrySchema),
  gaps: z.array(z.string().max(300)),
}).refine(manifest => new Set(manifest.months.map(entry => entry.month)).size === manifest.months.length, 'Duplicate months')
export type StorageManifestBase = z.infer<typeof storageManifestBase>
export const emptyManifest: StorageManifestBase = { version: 1, lastUpdated: null, months: [], gaps: [] }

function partition(events: TimelineEvent[], month: string, ctx: z.RefinementCtx) {
  const ids = new Set<string>()
  for (const [index, event] of events.entries()) {
    if (event.localDate.slice(0, 7) !== month || ids.has(event.id) ||
        (index > 0 && compareEvents(events[index - 1], event) > 0)) {
      ctx.addIssue({ code: 'custom', message: 'Invalid month partition, ordering, or duplicate ID' })
    }
    ids.add(event.id)
  }
}

export const monthlySchema = z.strictObject({
  version: z.literal(1),
  month: monthSchema,
  events: z.array(eventSchema),
}).superRefine((month, ctx) => partition(month.events, month.month, ctx))
export type MonthlyData = z.infer<typeof monthlySchema>

export const publicVersion = 2
export class UnsupportedVersionError extends Error {
  constructor() { super('Unsupported public data version') }
}
export const detailKinds = ['pr', 'issue', 'issue_comment', 'review_comment', 'review', 'commit', 'release'] as const
export type DetailKind = typeof detailKinds[number]
export function detailKindOf(type: TimelineEvent['type']): DetailKind {
  if (type.startsWith('pr_')) return 'pr'
  if (type.startsWith('issue_') && type !== 'issue_comment') return 'issue'
  return type as DetailKind
}
export const detailTextLimit = 20000

export function detailFilename(month: string): string {
  return 'details/' + monthFilename(month)
}
export const repositoriesFilename = 'repositories.json'

const fileReference = z.strictObject({ filename: z.string(), digest: digestSchema })
export const publicMonthEntrySchema = monthEntrySchema.safeExtend({
  details: fileReference.extend({ count: z.number().int().positive() }).optional(),
}).refine(entry => !entry.details || entry.details.filename === detailFilename(entry.month), 'Invalid detail public path')
export type MonthEntry = z.infer<typeof publicMonthEntrySchema>

export const manifestSchema = z.strictObject({
  version: z.literal(publicVersion),
  lastUpdated: timestampSchema.nullable(),
  window: windowSchema.optional(),
  recentThrough: daySchema.nullable().optional(),
  months: z.array(publicMonthEntrySchema),
  gaps: z.array(z.string().max(300)),
  repositories: fileReference.refine(file => file.filename === repositoriesFilename, 'Invalid repository public path').nullable(),
}).refine(manifest => new Set(manifest.months.map(entry => entry.month)).size === manifest.months.length, 'Duplicate months')
export type Manifest = z.infer<typeof manifestSchema>

export type PublicEvent = TimelineEvent & { details?: true }
export const publicEventSchema = z.looseObject({ details: z.literal(true).optional() }).transform((value, ctx): PublicEvent => {
  const { details, ...event } = value
  const parsed = eventSchema.safeParse(event)
  if (!parsed.success) {
    ctx.addIssue({ code: 'custom', message: 'Invalid public event' })
    return z.NEVER
  }
  return details ? { ...parsed.data, details } : parsed.data
})

export const publicMonthlySchema = z.strictObject({
  version: z.literal(publicVersion),
  month: monthSchema,
  events: z.array(publicEventSchema),
}).superRefine((month, ctx) => partition(month.events, month.month, ctx))

const positiveId = z.number().int().positive().safe()
export const detailSchema = z.strictObject({
  id: z.string().min(1).max(250),
  kind: z.enum(detailKinds),
  text: z.string().min(1).max(detailTextLimit * 2).refine(text => Array.from(text).length <= detailTextLimit, 'Detail text exceeds the limit'),
  truncated: z.literal(true).optional(),
  capturedAt: timestampSchema,
  path: z.string().min(1).max(1000).optional(),
  line: positiveId.optional(),
})
export type Detail = z.infer<typeof detailSchema>
export const detailFileSchema = z.strictObject({
  version: z.literal(publicVersion),
  month: monthSchema,
  details: z.array(detailSchema).min(1),
}).refine(file => file.details.every((detail, index) => index === 0 || compareText(file.details[index - 1].id, detail.id) < 0), 'Unordered or duplicate details')
export type DetailFile = z.infer<typeof detailFileSchema>

const repositoryName = repositorySchema.shape.name
const repositoryBase = { id: positiveId.optional(), names: z.array(repositoryName).min(1) }
export const repositoryEntrySchema = z.union([
  z.strictObject({
    ...repositoryBase,
    fullName: repositoryName,
    description: z.string().max(5000).nullable(),
    language: z.string().min(1).max(200).nullable(),
    topics: z.array(z.string().min(1).max(200)).max(100),
    stars: z.number().int().nonnegative().safe(),
    collectedAt: timestampSchema,
    url: z.url(),
  }).refine(entry => entry.url === 'https://github.com/' + entry.fullName, 'Invalid repository link'),
  z.strictObject({ ...repositoryBase, unavailable: z.literal(true) }),
])
export type RepositoryEntry = z.infer<typeof repositoryEntrySchema>
export const repositoryFileSchema = z.strictObject({
  version: z.literal(publicVersion),
  repositories: z.array(repositoryEntrySchema),
})
export type RepositoryFile = z.infer<typeof repositoryFileSchema>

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
