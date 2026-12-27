import { z } from 'zod'

import { monthEntrySchema, partition, windowSchema } from './dataset-storage'
import {
  daySchema,
  eventSchema,
  monthSchema,
  timestampSchema,
  type TimelineEvent,
} from './events'
import {
  detailFilename,
  fileReference,
  publicVersion,
  repositoriesFilename,
} from './public-context'

export {
  coverageForMonth,
  coverageSchema,
  digestSchema,
  emptyManifest,
  monthEntrySchema,
  monthFilename,
  monthlySchema,
  serialize,
  storageManifestBase,
  windowSchema,
  type Coverage,
  type MonthlyData,
  type StorageManifestBase,
  type StorageMonthEntry,
} from './dataset-storage'

export {
  UnsupportedVersionError,
  detailFileSchema,
  detailFilename,
  detailKindOf,
  detailKinds,
  detailSchema,
  detailTextLimit,
  publicVersion,
  repositoriesFilename,
  repositoryEntrySchema,
  repositoryFileSchema,
  type Detail,
  type DetailFile,
  type DetailKind,
  type RepositoryEntry,
  type RepositoryFile,
} from './public-context'

export const publicMonthEntrySchema = monthEntrySchema
  .safeExtend({
    details: fileReference.extend({ count: z.number().int().positive() }).optional(),
  })
  .refine(
    (entry) => !entry.details || entry.details.filename === detailFilename(entry.month),
    'Invalid detail public path',
  )
export type MonthEntry = z.infer<typeof publicMonthEntrySchema>

export const manifestSchema = z
  .strictObject({
    version: z.literal(publicVersion),
    lastUpdated: timestampSchema.nullable(),
    window: windowSchema.optional(),
    recentThrough: daySchema.nullable().optional(),
    months: z.array(publicMonthEntrySchema),
    gaps: z.array(z.string().max(300)),
    repositories: fileReference
      .refine(
        (file) => file.filename === repositoriesFilename,
        'Invalid repository public path',
      )
      .nullable(),
  })
  .refine(
    (manifest) =>
      new Set(manifest.months.map((entry) => entry.month)).size ===
      manifest.months.length,
    'Duplicate months',
  )
export type Manifest = z.infer<typeof manifestSchema>

export type PublicEvent = TimelineEvent & { details?: true }
export const publicEventSchema = z
  .looseObject({ details: z.literal(true).optional() })
  .transform((value, ctx): PublicEvent => {
    const { details, ...event } = value
    const parsed = eventSchema.safeParse(event)
    if (!parsed.success) {
      ctx.addIssue({ code: 'custom', message: 'Invalid public event' })
      return z.NEVER
    }
    return details ? { ...parsed.data, details } : parsed.data
  })

export const publicMonthlySchema = z
  .strictObject({
    version: z.literal(publicVersion),
    month: monthSchema,
    events: z.array(publicEventSchema),
  })
  .superRefine((month, ctx) => partition(month.events, month.month, ctx))
