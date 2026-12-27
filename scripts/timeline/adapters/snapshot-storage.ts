import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync,
  renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { digestSchema, monthlySchema, storageManifestBase, windowSchema, type Coverage } from '../../../src/timeline/dataset'
import { compareEvents, daySchema, timestampSchema, type TimelineEvent } from '../../../src/timeline/events'
import { exclusionHashes } from '../known-events'
import { settledSchema, type Settled } from '../day-progress'
import { SourceStore, sourceIndexesSchema, type Capture, type StoredCapture } from './source-store'

export function digest(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

export function atomicWrite(file: string, contents: string): void {
  mkdirSync(dirname(file), { recursive: true })
  const temporary = file + '.' + randomUUID() + '.tmp'
  const fd = openSync(temporary, 'wx')
  try {
    writeFileSync(fd, contents)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  try {
    renameSync(temporary, file)
    const directory = openSync(dirname(file), 'r')
    try { fsyncSync(directory) } finally { closeSync(directory) }
  } finally {
    rmSync(temporary, { force: true })
  }
}

const collectorSchema = z.strictObject({
  recentFrom: daySchema.nullable(),
  settled: settledSchema,
  exclusions: z.array(digestSchema).refine(values => new Set(values).size === values.length),
})

export const storageSchema = storageManifestBase.safeExtend({
  window: windowSchema,
  recentThrough: daySchema.nullable(),
  collector: collectorSchema,
  storageVersion: z.literal(5),
  sourceIndexes: sourceIndexesSchema,
  analysisExclusions: z.array(digestSchema),
  context: z.strictObject({
    pending: z.array(digestSchema).refine(values => new Set(values).size === values.length),
    unavailable: z.record(digestSchema, timestampSchema),
    repositories: z.record(digestSchema, timestampSchema),
    pendingRepositories: z.array(digestSchema).refine(values => new Set(values).size === values.length).optional(),
  }).optional(),
})

export type StorageManifest = z.infer<typeof storageSchema>
export const emptyCollector: StorageManifest['collector'] = { recentFrom: null, settled: {}, exclusions: [] }
export type Snapshot = { manifest: StorageManifest; events: TimelineEvent[]; sources: StoredCapture[] }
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
  context?: {
    pending?: string[]
    unavailable?: Record<string, string>
    repositories?: Record<string, string>
    pendingRepositories?: string[]
    settledRepositories?: string[]
  }
}

function readMonthEvents(
  objectsPath: string,
  entry: StorageManifest['months'][number],
  exclusions: readonly string[],
  ids: Set<string>,
): TimelineEvent[] {
  const bytes = readFileSync(join(objectsPath, entry.digest + '.json'))
  if (digest(bytes) !== entry.digest) throw new Error('Monthly digest mismatch: ' + entry.month)
  const monthly = monthlySchema.parse(JSON.parse(bytes.toString('utf8')))
  if (monthly.month !== entry.month || monthly.events.length !== entry.count) {
    throw new Error('Monthly manifest mismatch: ' + entry.month)
  }
  for (const event of monthly.events) {
    if (ids.has(event.id)) throw new Error('Duplicate event ID across months')
    if (exclusionHashes(event).some(hash => exclusions.includes(hash))) {
      throw new Error('Excluded event present in active snapshot')
    }
    ids.add(event.id)
  }
  return monthly.events
}

export function readSnapshot(root: string, sourceStore: SourceStore, requireClean = false): Snapshot {
  const manifestPath = join(root, 'manifest.json')
  const objectsPath = join(root, 'objects')
  const raw = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (raw?.storageVersion !== 5) throw new Error('Unsupported storage version: ' + String(raw?.storageVersion))
  const manifest = storageSchema.parse(raw)
  const events: TimelineEvent[] = []
  const ids = new Set<string>()
  const active = new Set<string>()
  for (const entry of manifest.months) {
    active.add(entry.digest + '.json')
    events.push(...readMonthEvents(objectsPath, entry, manifest.collector.exclusions, ids))
  }
  if (manifest.months.some((entry, index) => index > 0 && manifest.months[index - 1].month <= entry.month)) {
    throw new Error('Manifest months out of order')
  }
  if (requireClean && existsSync(objectsPath) && readdirSync(objectsPath).some(name => !active.has(name))) {
    throw new Error('Unreferenced snapshot objects; prepare or recover the store')
  }
  const sources = sourceStore.read(manifest.sourceIndexes)
  if (requireClean) sourceStore.check(manifest.sourceIndexes, sources, false)
  return { manifest, events: events.sort(compareEvents), sources }
}
