import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { monthlySchema } from '../../../src/timeline/dataset'
import type { TimelineEvent } from '../../../src/timeline/events'
import { exclusionHashes } from '../known-events'

import { storageSchema, type Snapshot, type StorageManifest } from './snapshot-schema'
import { isSourceObject, type SourceStore } from './source-store'
import { digest } from './stored-files'

export {
  emptyCollector,
  storageSchema,
  type ContextUpdate,
  type Snapshot,
  type StorageManifest,
  type Update,
} from './snapshot-schema'
export { atomicWrite, digest } from './stored-files'

type MonthEntry = StorageManifest['months'][number]

function readManifest(path: string): StorageManifest {
  const raw: unknown = JSON.parse(readFileSync(path).toString())
  const version = isSourceObject(raw) ? raw.storageVersion : undefined
  if (version !== 5) throw new Error('Unsupported storage version: ' + String(version))
  return storageSchema.parse(raw)
}

function readMonth(objectsPath: string, entry: MonthEntry): TimelineEvent[] {
  const bytes = readFileSync(join(objectsPath, entry.digest + '.json'))
  if (digest(bytes) !== entry.digest) {
    throw new Error('Monthly digest mismatch: ' + entry.month)
  }
  const { month, events } = monthlySchema.parse(JSON.parse(bytes.toString()))
  if (month !== entry.month || events.length !== entry.count) {
    throw new Error('Monthly manifest mismatch: ' + entry.month)
  }
  return events
}

function checkEvents(events: TimelineEvent[], exclusions: ReadonlySet<string>): void {
  if (new Set(events.map((event) => event.id)).size < events.length) {
    throw new Error('Duplicate event ID across months')
  }
  if (events.flatMap(exclusionHashes).some((hash) => exclusions.has(hash))) {
    throw new Error('Excluded event present in active snapshot')
  }
}

// Months run from the newest to the oldest, and so do the events inside each one.
function checkMonthOrder(entries: MonthEntry[]): void {
  const months = entries.map((entry) => entry.month)
  if (months.join() !== [...months].sort().reverse().join()) {
    throw new Error('Manifest months out of order')
  }
}

function checkObjects(objectsPath: string, entries: MonthEntry[]): void {
  const active = new Set(entries.map((entry) => entry.digest + '.json'))
  if (!existsSync(objectsPath)) return
  if (readdirSync(objectsPath).some((name) => !active.has(name))) {
    throw new Error('Unreferenced snapshot objects; prepare or recover the store')
  }
}

export function readSnapshot(
  root: string,
  sourceStore: SourceStore,
  requireClean: boolean,
): Snapshot {
  const manifest = readManifest(join(root, 'manifest.json'))
  const objectsPath = join(root, 'objects')
  const { months, collector, sourceIndexes } = manifest
  const events = months.flatMap((entry) => readMonth(objectsPath, entry))
  checkEvents(events, new Set(collector.exclusions))
  checkMonthOrder(months)
  if (requireClean) checkObjects(objectsPath, months)
  const sources = sourceStore.read(sourceIndexes)
  if (requireClean) sourceStore.check(sourceIndexes, sources, false)
  return { manifest, events, sources }
}
