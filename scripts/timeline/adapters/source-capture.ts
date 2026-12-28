import { z } from 'zod'

import { digestSchema } from '../../../src/timeline/dataset'
import {
  daySchema,
  eventSchema,
  sourceSchema,
  timestampSchema,
} from '../../../src/timeline/events'

import { canonicalJson, isSourceObject } from './source-json'

const metadataSchema = z.strictObject({
  source: sourceSchema,
  identity: z.string().min(1).max(2048),
  day: daySchema,
  actionRange: z
    .strictObject({ from: daySchema, to: daySchema })
    .refine((range) => range.from <= range.to)
    .optional(),
  dateUnknown: z.boolean().optional(),
  capturedAt: timestampSchema,
  kind: z.enum(['original', 'detail', 'comparison', 'later-recovery']),
  events: z.array(eventSchema),
  suppressed: z.boolean().optional(),
  retryable: z.boolean().optional(),
  gaps: z.array(z.string().max(300)).optional(),
})
const entrySchema = metadataSchema.extend({ digest: digestSchema })
export const indexSchema = z.array(entrySchema)
export const recordSchema = z.custom<Record<string, unknown>>(isSourceObject)

export type SourceEntry = z.infer<typeof entrySchema>
export type Capture = z.infer<typeof metadataSchema> & { record: Record<string, unknown> }
export type StoredCapture = Capture & { digest: string }

const largestRecord = 64 * 1024 * 1024

export function captureKey(entry: SourceEntry): string {
  const { source, identity, day, kind, digest } = entry
  return JSON.stringify([source, identity, day, kind, digest])
}

export function sourceEntry(capture: Capture, digest: string): SourceEntry {
  const { record: _record, ...metadata } = capture
  return entrySchema.parse({ ...metadata, digest })
}

// Diffs are fetched on demand; every other field of a file entry is evidence.
function withoutPatch(file: unknown): unknown {
  if (!isSourceObject(file)) return file
  const { patch: _patch, ...evidence } = file
  return evidence
}

export function recordBytes(value: unknown): string {
  const record = recordSchema.parse(value)
  const { files } = record
  const compact = Array.isArray(files)
    ? { ...record, files: files.map(withoutPatch) }
    : record
  const bytes = canonicalJson(compact)
  if (Buffer.byteLength(bytes) > largestRecord) {
    throw new Error('Source record exceeds bounded size')
  }
  return bytes
}

export function joinEntries(old: SourceEntry, entry: SourceEntry): SourceEntry {
  const events = new Map(
    [...old.events, ...entry.events].map((event) => [event.id, event]),
  )
  return {
    ...old,
    events: [...events.values()],
    retryable: old.retryable && entry.retryable ? true : undefined,
    ...(entry.suppressed ? { suppressed: true } : {}),
  }
}
