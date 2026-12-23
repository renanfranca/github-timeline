import { z } from 'zod'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { digestSchema, serialize } from '../../../src/timeline/dataset'
import { daySchema, eventSchema, monthSchema, sourceSchema, timestampSchema } from '../../../src/timeline/events'

const metadataSchema = z.strictObject({
  source: sourceSchema,
  identity: z.string().min(1).max(2048),
  day: daySchema,
  actionRange: z.strictObject({ from: daySchema, to: daySchema }).refine(range => range.from <= range.to).optional(),
  dateUnknown: z.boolean().optional(),
  capturedAt: timestampSchema,
  kind: z.enum(['original', 'detail', 'comparison', 'later-recovery']),
  events: z.array(eventSchema),
  suppressed: z.boolean().optional(),
  retryable: z.boolean().optional(),
  gaps: z.array(z.string().max(300)).optional(),
})
const entrySchema = metadataSchema.extend({ digest: digestSchema })
const indexSchema = z.array(entrySchema)
export const sourceIndexesSchema = z.record(monthSchema, digestSchema)
export const legacySourcesSchema = z.record(digestSchema, z.enum(['missing', 'recovered', 'unavailable']))
export type Capture = z.infer<typeof metadataSchema> & { record: Record<string, unknown> }
export type StoredCapture = Capture & { digest: string }

const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')

const losslessJson = JSON as typeof JSON & {
  rawJSON(value: string): object
  isRawJSON(value: unknown): boolean
}

// Preserve decimal tokens that cannot round-trip through a JS number.
function decimal(value: string): string {
  const [coefficient, exponent = '0'] = value.toLowerCase().split('e')
  const [whole, fraction = ''] = coefficient.split('.')
  const negative = whole.startsWith('-')
  const digits = (whole.replace('-', '') + fraction).replace(/^0+/, '')
  if (!digits) return '0'
  const trimmed = digits.replace(/0+$/, '')
  return (negative ? '-' : '') + trimmed + 'e' + (BigInt(exponent) - BigInt(fraction.length - digits.length + trimmed.length))
}

export function parseSourceJson(bytes: string): unknown {
  return JSON.parse(bytes, (_key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value === 'number' && (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value) ||
        context?.source !== undefined && decimal(context.source) !== decimal(String(value)))) {
      if (!context?.source) throw new Error('Missing lossless JSON number representation')
      return losslessJson.rawJSON(context.source)
    }
    return value
  })
}

function canonical(value: unknown): unknown {
  if (losslessJson.isRawJSON(value)) return value
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, canonical(item)]))
  }
  if (typeof value === 'number' && (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value))) throw new Error('Invalid source JSON number')
  return value
}

export function isSourceObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !losslessJson.isRawJSON(value)
}
const recordSchema = z.custom<Record<string, unknown>>(isSourceObject)

// Diffs are fetched on demand; every other field of a file entry is evidence.
function compactRecord(record: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(record.files)) return record
  return { ...record, files: record.files.map(file => isSourceObject(file) && 'patch' in file
    ? Object.fromEntries(Object.entries(file).filter(([key]) => key !== 'patch'))
    : file) }
}

export class SourceStore {
  constructor(private readonly root: string, private readonly write: (path: string, bytes: string) => void) {}

  private readObject(directory: string, digest: string): string {
    const bytes = readFileSync(join(this.root, directory, digest + '.json'))
    if (hash(bytes) !== digest) throw new Error('Source digest mismatch: ' + digest)
    return bytes.toString('utf8')
  }

  read(indexes: Record<string, string>): StoredCapture[] {
    const captures: StoredCapture[] = []
    const records = new Map<string, Record<string, unknown>>()
    for (const [month, digest] of Object.entries(indexes)) {
      const entries = indexSchema.parse(JSON.parse(this.readObject('source-indexes', digest)))
      const identities = new Set<string>()
      for (const entry of entries) {
        if (!entry.day.startsWith(month)) throw new Error('Invalid source month')
        const identity = captureKey(entry)
        if (identities.has(identity)) throw new Error('Duplicate source capture')
        identities.add(identity)
        let record = records.get(entry.digest)
        if (!record) {
          record = recordSchema.parse(parseSourceJson(this.readObject('source-objects', entry.digest)))
          records.set(entry.digest, record)
        }
        captures.push({ ...entry, record })
      }
    }
    return captures
  }

  stage(previous: StoredCapture[], incoming: Capture[]): Record<string, string> {
    const entries = new Map<string, z.infer<typeof entrySchema>>()
    for (const capture of previous) {
      const entry = entrySchema.parse(Object.fromEntries(Object.entries(capture).filter(([key]) => key !== 'record')))
      entries.set(captureKey(entry), entry)
    }
    for (const { record, ...metadata } of incoming) {
      const bytes = JSON.stringify(canonical(compactRecord(recordSchema.parse(record)))) + '\n'
      if (Buffer.byteLength(bytes) > 64 * 1024 * 1024) throw new Error('Source record exceeds bounded size')
      const digest = hash(bytes)
      const entry = entrySchema.parse({ ...metadata, digest })
      const key = captureKey(entry)
      const old = entries.get(key)
      if (old) {
        const events = [...new Map([...old.events, ...entry.events].map(event => [event.id, event])).values()]
        entries.set(key, { ...old, events, retryable: old.retryable && entry.retryable ? true : undefined, ...(old.suppressed || entry.suppressed ? { suppressed: true } : {}) })
      } else {
        const file = join(this.root, 'source-objects', digest + '.json')
        if (!existsSync(file)) this.write(file, bytes)
        entries.set(key, entry)
      }
    }
    const groups = new Map<string, z.infer<typeof entrySchema>[]>()
    for (const entry of entries.values()) {
      const month = entry.day.slice(0, 7)
      const group = groups.get(month) ?? []
      group.push(entry)
      groups.set(month, group)
    }
    return Object.fromEntries([...groups].sort(([a], [b]) => a.localeCompare(b)).map(([month, group]) => {
      const bytes = serialize(group.sort((a, b) => captureKey(a).localeCompare(captureKey(b))))
      const digest = hash(bytes)
      const file = join(this.root, 'source-indexes', digest + '.json')
      if (!existsSync(file)) this.write(file, bytes)
      return [month, digest]
    }))
  }

  check(indexes: Record<string, string>, captures: StoredCapture[], prune: boolean): void {
    for (const [directory, digests] of [
      ['source-indexes', Object.values(indexes)], ['source-objects', captures.map(entry => entry.digest)],
    ] as const) {
      const path = join(this.root, directory)
      const active = new Set(digests.map(digest => digest + '.json'))
      if (!existsSync(path)) continue
      for (const file of readdirSync(path)) {
        if (active.has(file)) continue
        if (!prune) throw new Error('Unreferenced source object: ' + file)
        rmSync(join(path, file), { force: true })
      }
    }
  }
}

function captureKey(entry: Pick<StoredCapture, 'source' | 'identity' | 'day' | 'kind' | 'digest'>): string {
  return JSON.stringify([entry.source, entry.identity, entry.day, entry.kind, entry.digest])
}
