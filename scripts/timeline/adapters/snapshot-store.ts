import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { spawnSync } from 'node:child_process'
import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync,
  renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { coverageSchema, digestSchema, emptyManifest, manifestSchema, monthEntrySchema, monthlySchema, monthFilename, serialize, type Coverage, type Manifest } from '../../../src/timeline/dataset'
import { compareEvents, compareText, timestampSchema, type TimelineEvent } from '../../../src/timeline/events'
import { exclusionHashes, logicalHash } from '../known-events'
import { reconcile } from '../../../src/timeline/reconcile'
import { civilDate, localDate, parsePeriod, periodMonths, utcBounds } from '../../../src/timeline/calendar'

export function digest(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

function atomicWrite(file: string, contents: string): void {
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
  checkpoints: z.strictObject({
    'rest-search': timestampSchema.optional(),
    'rest-events': timestampSchema.optional(),
  }),
  exclusions: z.array(digestSchema).refine(values => new Set(values).size === values.length),
})
const storageSchema = manifestSchema.safeExtend({
  storageVersion: z.literal(2),
  collector: collectorSchema,
})
type StorageManifest = z.infer<typeof storageSchema>
const emptyCollector: StorageManifest['collector'] = { checkpoints: {}, exclusions: [] }

const legacyCoverage = z.strictObject({ ...coverageSchema.shape, source: z.union([coverageSchema.shape.source, z.literal('visibility')]) })
  .refine(record => record.from <= record.to, 'Reversed coverage interval')
const legacyMonth = z.strictObject({ ...monthEntrySchema.shape, coverage: z.array(legacyCoverage) })
  .refine(entry => entry.filename === monthFilename(entry.month), 'Invalid monthly public path')
const legacySchema = z.strictObject({ ...manifestSchema.shape, months: z.array(legacyMonth) })
  .refine(manifest => new Set(manifest.months.map(entry => entry.month)).size === manifest.months.length, 'Duplicate months')

function publicManifest(manifest: StorageManifest): Manifest {
  const { version, lastUpdated, months, gaps } = manifest
  return manifestSchema.parse({ version, lastUpdated, months, gaps })
}

function migrateManifest(raw: unknown): StorageManifest {
  const legacy = legacySchema.parse(raw)
  const months = legacy.months.map(entry => ({
    ...entry,
    coverage: entry.coverage.flatMap(record => record.source === 'visibility' ? [] : [coverageSchema.parse(record)]),
  }))
  const search = months.flatMap(entry => entry.coverage)
    .filter(record => record.source === 'rest-search')
    .sort((a, b) => a.from.localeCompare(b.from))
  let end: string | undefined
  for (const record of search) {
    if (record.status !== 'consulted' || end && record.from > end) break
    const next = civilDate(record.to).add({ days: 1 }).toString()
    if (!end || next > end) end = next
  }
  if (end && legacy.lastUpdated && end > localDate(legacy.lastUpdated)) end = localDate(legacy.lastUpdated)
  if (!legacy.lastUpdated) end = undefined
  const checkpoints = end ? { 'rest-search': utcBounds({ kind: 'date', from: end, to: end }).start } : {}
  return storageSchema.parse({ ...legacy, months, storageVersion: 2, collector: { checkpoints, exclusions: [] } })
}

function subtractCoverage(record: Coverage, interval: Coverage): Coverage[] {
  if (record.source !== interval.source || record.to < interval.from || record.from > interval.to) return [record]
  const remaining: Coverage[] = []
  if (record.from < interval.from) remaining.push({ ...record, to: civilDate(interval.from).subtract({ days: 1 }).toString() })
  if (record.to > interval.to) remaining.push({ ...record, from: civilDate(interval.to).add({ days: 1 }).toString() })
  return remaining
}

function mergeCoverage(records: Coverage[], incoming: Coverage): Coverage[] {
  let additions = [incoming]
  if (incoming.status !== 'consulted') {
    for (const consulted of records.filter(record => record.status === 'consulted')) {
      additions = additions.flatMap(record => subtractCoverage(record, consulted))
    }
  }
  let remaining = records
  for (const addition of additions) remaining = remaining.flatMap(record => subtractCoverage(record, addition))
  const ordered = [...remaining, ...additions].sort((a, b) => compareText(a.source + a.from + a.to, b.source + b.from + b.to))
  const merged: Coverage[] = []
  for (const record of ordered) {
    const previous = merged.at(-1)
    if (previous && previous.source === record.source && previous.status === record.status &&
        serialize(previous.reasons) === serialize(record.reasons) &&
        civilDate(previous.to).add({ days: 1 }).toString() === record.from) {
      merged[merged.length - 1] = { ...previous, to: record.to }
    } else merged.push(record)
  }
  return merged
}

export type Snapshot = { manifest: StorageManifest; events: TimelineEvent[] }
export type Update = {
  events?: TimelineEvent[]
  preserveExisting?: boolean
  checkpoints?: StorageManifest['collector']['checkpoints']
  coverage?: Coverage[]
  removeId?: string
  gaps?: string[]
  successful?: boolean
}

export class SnapshotStore {
  constructor(readonly root = 'timeline-data', private readonly clock = () => new Date().toISOString()) {}

  private get manifestPath() { return join(this.root, 'manifest.json') }
  private get objectsPath() { return join(this.root, 'objects') }

  private locked<T>(operation: () => T): T {
    mkdirSync(this.root, { recursive: true })
    // The child acquires an OS lock on the inherited open file description.
    // The parent holds it until closing the descriptor, including on process death.
    const fd = openSync(join(this.root, '.lock'), 'a')
    try {
      const result = spawnSync('flock', ['-x', '-w', '15', '3'], { stdio: ['ignore', 'pipe', 'pipe', fd] })
      if (result.status !== 0) throw new Error('Cannot acquire snapshot lock; retry when the writer exits (util-linux flock required)')
      return operation()
    } finally {
      closeSync(fd)
    }
  }

  initialize(): void {
    this.locked(() => {
      mkdirSync(this.objectsPath, { recursive: true })
      if (!existsSync(this.manifestPath)) atomicWrite(this.manifestPath, serialize(storageSchema.parse({ ...emptyManifest, storageVersion: 2, collector: emptyCollector })))
    })
  }

  private readUnlocked(requireClean = false, migrate = false): Snapshot {
    const raw = JSON.parse(readFileSync(this.manifestPath, 'utf8'))
    if (raw.storageVersion === undefined && !migrate) throw new Error('Legacy dataset; run npm run timeline:migrate')
    const manifest = raw.storageVersion === undefined ? migrateManifest(raw) : storageSchema.parse(raw)
    const events: TimelineEvent[] = []
    const ids = new Set<string>()
    const active = new Set<string>()
    for (const entry of manifest.months) {
      const name = entry.digest + '.json'
      active.add(name)
      const bytes = readFileSync(join(this.objectsPath, name))
      if (digest(bytes) !== entry.digest) throw new Error('Monthly digest mismatch: ' + entry.month)
      const monthly = monthlySchema.parse(JSON.parse(bytes.toString('utf8')))
      if (monthly.month !== entry.month || monthly.events.length !== entry.count) throw new Error('Monthly manifest mismatch: ' + entry.month)
      for (const event of monthly.events) {
        if (ids.has(event.id)) throw new Error('Duplicate event ID across months')
        if (exclusionHashes(event).some(hash => manifest.collector.exclusions.includes(hash))) throw new Error('Excluded event present in active snapshot')
        ids.add(event.id)
        events.push(event)
      }
    }
    if (manifest.months.some((entry, index) => index > 0 && manifest.months[index - 1].month <= entry.month)) throw new Error('Manifest months out of order')
    if (requireClean && existsSync(this.objectsPath) && readdirSync(this.objectsPath).some(name => !active.has(name))) throw new Error('Unreferenced snapshot objects; prepare or recover the store')
    return { manifest, events: events.sort(compareEvents) }
  }

  migrate(checkpoint?: (phase: 'staged' | 'committed') => void): Snapshot {
    return this.locked(() => {
      const snapshot = this.readUnlocked(false, true)
      const contents = serialize(snapshot.manifest)
      checkpoint?.('staged')
      if (contents !== readFileSync(this.manifestPath, 'utf8')) atomicWrite(this.manifestPath, contents)
      checkpoint?.('committed')
      this.prune(snapshot.manifest)
      return snapshot
    })
  }

  read(): Snapshot {
    return this.locked(() => this.readUnlocked())
  }

  validate(): Snapshot {
    return this.locked(() => this.readUnlocked(true))
  }

  private prune(manifest: Manifest): void {
    mkdirSync(this.objectsPath, { recursive: true })
    const active = new Set(manifest.months.map(entry => entry.digest + '.json'))
    for (const entry of readdirSync(this.objectsPath)) {
      if (!active.has(entry)) rmSync(join(this.objectsPath, entry), { force: true })
    }
    for (const entry of readdirSync(this.root)) {
      if (entry.endsWith('.tmp')) rmSync(join(this.root, entry), { force: true })
    }
  }

  recover(): Snapshot {
    return this.locked(() => {
      const snapshot = this.readUnlocked()
      this.prune(snapshot.manifest)
      return snapshot
    })
  }

  remove(id: string, checkpoint?: (phase: 'staged' | 'committed') => void): Snapshot {
    return this.update({ removeId: id }, checkpoint)
  }

  update(update: Update, checkpoint?: (phase: 'staged' | 'committed') => void): Snapshot & { conflicts: string[] } {
    return this.locked(() => {
      const previous = this.readUnlocked()
      this.prune(previous.manifest)
      const exclusions = new Set(previous.manifest.collector.exclusions)
      if (update.removeId) {
        const selected = previous.events.find(event => event.id === update.removeId)
        if (!selected) {
          if (exclusions.has(logicalHash(update.removeId))) return { ...previous, conflicts: [] }
          throw new Error('Unknown logical event ID; inspect the active monthly data and retry')
        }
        exclusionHashes(selected).forEach(hash => exclusions.add(hash))
      }
      const eligible = (event: TimelineEvent) => !exclusionHashes(event).some(hash => exclusions.has(hash))
      const result = reconcile(previous.events.filter(eligible), (update.events ?? []).filter(eligible), update.preserveExisting)
      const coverages = new Map<string, Coverage[]>()
      for (const entry of previous.manifest.months) {
        if (entry.coverage.length || entry.count === 0 || update.removeId && previous.events.some(event => event.id === update.removeId && event.localDate.startsWith(entry.month))) coverages.set(entry.month, entry.coverage)
      }
      for (const item of update.coverage ?? []) {
        const coverage = coverageSchema.parse(result.conflictSources.has(item.source) ? {
          ...item, status: 'partial', reasons: [...new Set([...item.reasons, 'identity-conflict'])].sort(),
        } : item)
        for (const month of periodMonths(parsePeriod(new URLSearchParams({ from: coverage.from, to: coverage.to }), ''))) {
          const old = coverages.get(month) ?? []
          const period = parsePeriod(new URLSearchParams({ month }), '')
          const clipped = { ...coverage, from: coverage.from > period.from ? coverage.from : period.from, to: coverage.to < period.to ? coverage.to : period.to }
          coverages.set(month, mergeCoverage(old, clipped))
        }
      }
      const groups = new Map<string, TimelineEvent[]>()
      for (const event of result.events) {
        const month = event.localDate.slice(0, 7)
        const group = groups.get(month) ?? []
        group.push(event)
        groups.set(month, group)
      }
      const months = [...new Set([...coverages.keys(), ...groups.keys()])].sort().reverse().map(month => {
        const events = groups.get(month) ?? []
        const data = serialize(monthlySchema.parse({ version: 1, month, events }))
        const hash = digest(data)
        const file = join(this.objectsPath, hash + '.json')
        if (!existsSync(file)) atomicWrite(file, data)
        const coverage = (coverages.get(month) ?? []).sort((a, b) => compareText(a.source + a.from + a.to, b.source + b.from + b.to))
        return { month, filename: monthFilename(month), digest: hash, count: events.length, coverage }
      })
      const gaps = [...new Set([...(update.gaps ?? previous.manifest.gaps), ...result.conflicts.map(() => 'Unresolved event identity conflict')])].sort()
      const checkpoints = { ...previous.manifest.collector.checkpoints }
      for (const source of ['rest-events', 'rest-search'] as const) {
        const next = update.checkpoints?.[source]
        const old = checkpoints[source]
        if (next && !result.conflictSources.has(source) && (!old || Date.parse(next) > Date.parse(old))) checkpoints[source] = next
      }
      const collector = { checkpoints, exclusions: [...exclusions].sort() }
      const unchanged = serialize(collector) === serialize(previous.manifest.collector) && serialize(months) === serialize(previous.manifest.months) && serialize(gaps) === serialize(previous.manifest.gaps)
      const manifest = storageSchema.parse({ ...previous.manifest, collector, months, gaps, lastUpdated: unchanged || update.successful === false ? previous.manifest.lastUpdated : this.clock() })
      checkpoint?.('staged')
      if (!unchanged) atomicWrite(this.manifestPath, serialize(manifest))
      checkpoint?.('committed')
      this.prune(manifest)
      return { ...this.readUnlocked(true), conflicts: result.conflicts }
    })
  }

  validatePublic(target = 'docs/public/data'): string {
    return this.locked(() => {
      const snapshot = this.readUnlocked(true)
      const manifest = readFileSync(join(target, 'manifest.json'))
      if (!manifest.equals(Buffer.from(serialize(publicManifest(snapshot.manifest))))) throw new Error('Public manifest differs from active snapshot')
      for (const entry of snapshot.manifest.months) {
        const bytes = readFileSync(join(target, entry.filename))
        if (digest(bytes) !== entry.digest || !bytes.equals(readFileSync(join(this.objectsPath, entry.digest + '.json')))) {
          throw new Error('Public monthly object differs from active snapshot: ' + entry.month)
        }
      }
      return digest(manifest)
    })
  }

  prepare(target = 'docs/public/data'): Snapshot {
    return this.locked(() => {
      const snapshot = this.readUnlocked()
      this.prune(snapshot.manifest)
      const staging = target + '.' + randomUUID() + '.tmp'
      try {
        atomicWrite(join(staging, 'manifest.json'), serialize(publicManifest(snapshot.manifest)))
        for (const entry of snapshot.manifest.months) {
          atomicWrite(join(staging, entry.filename), readFileSync(join(this.objectsPath, entry.digest + '.json'), 'utf8'))
        }
        rmSync(target, { recursive: true, force: true })
        renameSync(staging, target)
      } finally {
        rmSync(staging, { recursive: true, force: true })
      }
      return snapshot
    })
  }
}
