import { z } from 'zod'

import {
  digestSchema,
  storageManifestBase,
  windowSchema,
  type Coverage,
} from '../../../src/timeline/dataset'
import {
  daySchema,
  timestampSchema,
  type TimelineEvent,
} from '../../../src/timeline/events'
import { settledSchema, type Settled } from '../day-progress'

import { sourceIndexesSchema, type Capture, type StoredCapture } from './source-store'

const uniqueHashes = z
  .array(digestSchema)
  .refine((hashes) => new Set(hashes).size === hashes.length)
const checkedAt = z.record(digestSchema, timestampSchema)

export const storageSchema = storageManifestBase.safeExtend({
  window: windowSchema,
  recentThrough: daySchema.nullable(),
  collector: z.strictObject({
    recentFrom: daySchema.nullable(),
    settled: settledSchema,
    exclusions: uniqueHashes,
  }),
  storageVersion: z.literal(5),
  sourceIndexes: sourceIndexesSchema,
  analysisExclusions: z.array(digestSchema),
  context: z
    .strictObject({
      pending: uniqueHashes,
      unavailable: checkedAt,
      repositories: checkedAt,
      pendingRepositories: uniqueHashes.optional(),
    })
    .optional(),
})

export type StorageManifest = z.infer<typeof storageSchema>
export const emptyCollector: StorageManifest['collector'] = {
  recentFrom: null,
  settled: {},
  exclusions: [],
}
export type Snapshot = {
  manifest: StorageManifest
  events: TimelineEvent[]
  sources: StoredCapture[]
}
export type ContextUpdate = {
  pending?: string[]
  unavailable?: Record<string, string>
  repositories?: Record<string, string>
  pendingRepositories?: string[]
  settledRepositories?: string[]
}
export type Update = {
  events?: TimelineEvent[]
  captures?: Capture[]
  rebuild?: boolean
  preserveExisting?: boolean
  recentFrom?: string
  settled?: Settled
  window?: StorageManifest['window']
  recentEligible?: string
  coverage?: Coverage[]
  removeId?: string
  gaps?: string[]
  successful?: boolean
  context?: ContextUpdate
}
