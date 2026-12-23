import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { spawnSync } from 'node:child_process'
import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync,
  renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { coverageSchema, detailFileSchema, detailFilename, digestSchema, emptyManifest, manifestSchema, monthEntrySchema, monthlySchema, monthFilename, publicMonthlySchema, publicVersion, repositoryFileSchema, repositoriesFilename, serialize, storageManifestBase, windowSchema, type Coverage, type Manifest, type PublicEvent } from '../../../src/timeline/dataset'
import { ContextIndex, repositoryHash } from '../context'
import { actionIdentity, sameAction, withRepositoryId, compareEvents, compareText, daySchema, timestampSchema, type TimelineEvent, type Source } from '../../../src/timeline/events'
import { bridgeHashes, exclusionHashes, logicalHash, removalHashes, removedIdHash } from '../known-events'
import { reconcile, resourceConflicts } from '../../../src/timeline/reconcile'
import { civilDate, eligibleDay, localDate, parsePeriod, periodMonths, shiftDay, utcBounds } from '../../../src/timeline/calendar'

import { analysisHashes, exportEvidence } from '../analysis-export'
import { SourceStore, sourceIndexesSchema, legacySourcesSchema, type Capture, type StoredCapture } from './source-store'

import { consultationThrough, settledSchema, unionRanges, missingRanges, type Settled } from '../day-progress'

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

const v2CollectorSchema = z.strictObject({
  checkpoints: z.strictObject({
    'rest-search': timestampSchema.optional(),
    'rest-events': timestampSchema.optional(),
  }),
  exclusions: z.array(digestSchema).refine(values => new Set(values).size === values.length),
})
const v2Schema = storageManifestBase.safeExtend({
  storageVersion: z.literal(2),
  collector: v2CollectorSchema,
})
const collectorSchema = z.strictObject({
  recentFrom: daySchema.nullable(),
  settled: settledSchema,
  exclusions: v2CollectorSchema.shape.exclusions,
})
const v3Schema = storageManifestBase.safeExtend({
  storageVersion: z.literal(3),
  window: windowSchema,
  recentThrough: daySchema.nullable(),
  collector: collectorSchema,
})
const storageSchema = storageManifestBase.safeExtend({
  window: windowSchema,
  recentThrough: daySchema.nullable(),
  collector: collectorSchema,
  storageVersion: z.literal(4),
  sourceIndexes: sourceIndexesSchema,
  legacySources: legacySourcesSchema,
  legacyAttempts: z.record(digestSchema, timestampSchema),
  legacyRecovery: z.strictObject({ settled: settledSchema, pending: settledSchema }).optional(),
  analysisExclusions: z.array(digestSchema),
  context: z.strictObject({
    pending: z.array(digestSchema).refine(values => new Set(values).size === values.length),
    unavailable: z.record(digestSchema, timestampSchema),
    repositories: z.record(digestSchema, timestampSchema),
    pendingRepositories: z.array(digestSchema).refine(values => new Set(values).size === values.length).optional(),
  }).optional(),
})
type StorageManifest = z.infer<typeof storageSchema>
const emptyCollector: StorageManifest['collector'] = { recentFrom: null, settled: {}, exclusions: [] }

const legacyCoverage = z.strictObject({ ...coverageSchema.shape, source: z.union([coverageSchema.shape.source, z.literal('visibility')]) })
  .refine(record => record.from <= record.to, 'Reversed coverage interval')
const legacyMonth = z.strictObject({ ...monthEntrySchema.shape, coverage: z.array(legacyCoverage) })
  .refine(entry => entry.filename === monthFilename(entry.month), 'Invalid monthly public path')
const legacySchema = z.strictObject({ ...storageManifestBase.shape, months: z.array(legacyMonth) })
  .refine(manifest => new Set(manifest.months.map(entry => entry.month)).size === manifest.months.length, 'Duplicate months')


function migrateLegacy(raw: unknown): z.infer<typeof v2Schema> {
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
  return v2Schema.parse({ ...legacy, months, storageVersion: 2, collector: { checkpoints, exclusions: [] } })
}

function migrateManifest(raw: unknown): z.infer<typeof v3Schema> {
  const version = (raw as { storageVersion?: number }).storageVersion
  if (version === 3) return v3Schema.parse(raw)
  const legacy = version === undefined ? migrateLegacy(raw) : v2Schema.parse(raw)
  const checkpoints = legacy.collector.checkpoints
  const dates = Object.values(checkpoints).map(localDate).sort()
  const recentFrom = dates[0] ?? (legacy.lastUpdated ? localDate(legacy.lastUpdated) : null)
  const settled: Settled = {}
  const months = legacy.months.map(entry => ({
    ...entry,
    coverage: entry.coverage.flatMap(record => {
      const checkpoint = record.source === 'gharchive' ? undefined : checkpoints[record.source]
      const through = checkpoint ? shiftDay(localDate(checkpoint), -1) : null
      const full = record.source === 'gharchive' && (record.status === 'consulted' || fullArchiveConsultation(record))
      const end = full ? record.to : through && record.to > through ? through : record.to
      if ((full || record.status === 'consulted' && checkpoint) && end >= record.from) {
        settled[record.source] = unionRanges([...(settled[record.source] ?? []), { from: record.from, to: end }])
      }
      if (record.status === 'consulted' && through && record.to > through) {
        return [
          ...(record.from <= through ? [{ ...record, to: through }] : []),
          { ...record, from: record.from > through ? record.from : shiftDay(through, 1), status: 'partial' as const,
            reasons: [...new Set([...record.reasons, 'partial-day'])].sort() },
        ]
      }
      return [record]
    }),
  }))
  return v3Schema.parse({
    ...legacy, months, storageVersion: 3,
    window: { from: null, through: legacy.lastUpdated ? eligibleDay(legacy.lastUpdated) : null },
    recentThrough: null,
    collector: { recentFrom, settled, exclusions: legacy.collector.exclusions },
  })
}

function subtractCoverage(record: Coverage, interval: Coverage): Coverage[] {
  if (record.source !== interval.source || record.to < interval.from || record.from > interval.to) return [record]
  const remaining: Coverage[] = []
  if (record.from < interval.from) remaining.push({ ...record, to: civilDate(interval.from).subtract({ days: 1 }).toString() })
  if (record.to > interval.to) remaining.push({ ...record, from: civilDate(interval.to).add({ days: 1 }).toString() })
  return remaining
}

function fullArchiveConsultation(record: Coverage): boolean {
  return record.source === 'gharchive' && record.status !== 'deferred' &&
    record.reasons.includes('archive-declared-full') &&
    !record.reasons.some(reason => ['archive-invalid-record', 'archive-invalid-or-failed-record', 'identity-conflict',
      'unverified-commit', 'unverified-pr-transition', 'unverified-commit-comparison'].includes(reason))
}

function mergeCoverage(records: Coverage[], incoming: Coverage): Coverage[] {
  let additions = [incoming]
  const expiredFeed = incoming.source === 'rest-events' && incoming.status === 'partial' &&
    incoming.reasons.includes('events-missed-window') &&
    incoming.reasons.every(reason => reason === 'events-missed-window' || reason === 'events-retention-limit')
  const preserved = records.filter(record => record.status === 'consulted' || fullArchiveConsultation(record) ||
    expiredFeed && record.source === 'rest-events')
  let separate: Coverage[] = []
  if (incoming.status !== 'consulted' && !fullArchiveConsultation(incoming)) {
    for (const consulted of preserved) {
      if (incoming.source === 'gharchive' && consulted.source === 'gharchive' &&
          incoming.from <= consulted.to && incoming.to >= consulted.from &&
          incoming.reasons.some(reason => reason.includes('invalid') || reason.includes('failed') || reason === 'identity-conflict')) {
        separate.push({
          ...incoming, from: incoming.from > consulted.from ? incoming.from : consulted.from,
          to: incoming.to < consulted.to ? incoming.to : consulted.to,
        })
      }
      additions = additions.flatMap(record => subtractCoverage(record, consulted))
    }
  }
  let remaining = records
  for (const addition of additions) remaining = remaining.flatMap(record => subtractCoverage(record, addition))
  // Repeated failed samples retain the original full consultation and one copy of the diagnostic.
  separate = separate.filter(record => !remaining.some(existing => serialize(existing) === serialize(record)))
  const ordered = [...remaining, ...additions, ...separate].sort((a, b) => compareText(a.source + a.from + a.to, b.source + b.from + b.to))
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

export type Snapshot = { manifest: StorageManifest; events: TimelineEvent[]; sources: StoredCapture[] }
export type Update = {
  events?: TimelineEvent[]
  captures?: Capture[]
  rebuild?: boolean
  legacySources?: StorageManifest['legacySources']
  legacyAttempts?: StorageManifest['legacyAttempts']
  recoveryConsultation?: { source: Source; day: string; complete: boolean }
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

export class SnapshotStore {
  constructor(readonly root = 'timeline-data', private readonly clock = () => new Date().toISOString()) {}

  private get sourceStore() { return new SourceStore(this.root, atomicWrite) }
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
      if (!existsSync(this.manifestPath)) atomicWrite(this.manifestPath, serialize(storageSchema.parse({ ...emptyManifest, storageVersion: 4, sourceIndexes: {}, legacySources: {}, legacyAttempts: {}, analysisExclusions: [], window: { from: null, through: eligibleDay(this.clock()) }, recentThrough: null, collector: emptyCollector })))
    })
  }

  private readUnlocked(requireClean = false, migrate = false): Snapshot {
    const raw = JSON.parse(readFileSync(this.manifestPath, 'utf8'))
    if (raw.storageVersion !== 4 && !migrate) throw new Error('Legacy dataset; run npm run timeline:migrate')
    const manifest = raw.storageVersion !== 4
      ? storageSchema.parse({ ...migrateManifest(raw), storageVersion: 4, sourceIndexes: {}, legacySources: {}, legacyAttempts: {}, analysisExclusions: [] })
      : storageSchema.parse(raw)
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
    if (raw.storageVersion !== 4) {
      manifest.legacySources = Object.fromEntries(events.map(event => [logicalHash(event.id), 'missing']))
    }
    const sources = this.sourceStore.read(manifest.sourceIndexes)
    if (requireClean) this.sourceStore.check(manifest.sourceIndexes, sources, false)
    return { manifest, events: events.sort(compareEvents), sources }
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

  private prune(manifest: StorageManifest): void {
    this.sourceStore.check(manifest.sourceIndexes, this.sourceStore.read(manifest.sourceIndexes), true)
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
      const analysisExclusions = new Set(previous.manifest.analysisExclusions)
      // Older v4 removals can have source-linked projections but only exact
      // exclusion hashes. Recover their scoped evidence once, when available.
      for (const capture of previous.sources) {
        for (const event of capture.events) {
          if (exclusions.has(removedIdHash(event.id)) || !exclusions.has(logicalHash(event.id))) continue
          removalHashes(event).forEach(hash => exclusions.add(hash))
        }
      }
      if (update.removeId) {
        const selected = previous.events.find(event => event.id === update.removeId)
        if (!selected) {
          if (exclusions.has(logicalHash(update.removeId)) || exclusions.has(removedIdHash(update.removeId))) return { ...previous, conflicts: [] }
          throw new Error('Unknown logical event ID; inspect the active monthly data and retry')
        }
        removalHashes(selected).forEach(hash => exclusions.add(hash))
        analysisHashes(selected).forEach(hash => analysisExclusions.add(hash))
      }
      const incoming = update.rebuild ? previous.sources.flatMap(capture => capture.events) : update.events ?? []
      const bindingConflicts = new Set<Source>()
      const bindings = new Map<string, TimelineEvent[]>()
      for (const event of incoming) {
        if (event.repository.id === undefined) continue
        for (const hash of bridgeHashes(actionIdentity(event), 'provisional')) {
          if (!exclusions.has(hash)) continue
          const candidates = bindings.get(hash) ?? []
          candidates.push(event)
          bindings.set(hash, candidates)
        }
      }
      for (const [hash, candidates] of bindings) {
        if (new Set(candidates.map(event => event.repository.id)).size > 1) {
          candidates.forEach(event => event.sourceRefs.forEach(ref => bindingConflicts.add(ref.source)))
          continue
        }
        exclusions.delete(hash)
        candidates.forEach(event => {
          removalHashes(event).forEach(key => exclusions.add(key))
          analysisHashes(event).forEach(key => analysisExclusions.add(key))
        })
      }
      const eligible = (event: TimelineEvent) => !exclusionHashes(event).some(hash => exclusions.has(hash))
      const result = incoming.length || update.removeId || exclusions.size !== previous.manifest.collector.exclusions.length
        ? reconcile(previous.events.filter(eligible), incoming.filter(eligible), update.rebuild || update.preserveExisting)
        : { events: previous.events, conflicts: [], conflictSources: new Set<Source>() }
      if (bindingConflicts.size) {
        result.conflicts.push('Ambiguous excluded repository identity')
        bindingConflicts.forEach(source => result.conflictSources.add(source))
      }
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
      const previousGroups = new Map<string, TimelineEvent[]>()
      for (const event of previous.events) {
        const month = event.localDate.slice(0, 7)
        const group = previousGroups.get(month) ?? []
        group.push(event)
        previousGroups.set(month, group)
      }
      const previousEntries = new Map(previous.manifest.months.map(entry => [entry.month, entry]))
      const groups = new Map<string, TimelineEvent[]>()
      for (const event of result.events) {
        const month = event.localDate.slice(0, 7)
        const group = groups.get(month) ?? []
        group.push(event)
        groups.set(month, group)
      }
      const months = [...new Set([...coverages.keys(), ...groups.keys()])].sort().reverse().map(month => {
        const events = groups.get(month) ?? []
        const old = previousEntries.get(month)
        let hash: string
        if (old && serialize(previousGroups.get(month) ?? []) === serialize(events)) hash = old.digest
        else {
          const data = serialize(monthlySchema.parse({ version: 1, month, events }))
          hash = digest(data)
          const file = join(this.objectsPath, hash + '.json')
          if (!existsSync(file)) atomicWrite(file, data)
        }
        const coverage = (coverages.get(month) ?? []).sort((a, b) => compareText(a.source + a.from + a.to, b.source + b.from + b.to))
        return { month, filename: monthFilename(month), digest: hash, count: events.length, coverage }
      })
      const gaps = [...new Set([...(update.gaps ?? previous.manifest.gaps), ...result.conflicts.map(() => 'Unresolved event identity conflict')])].sort()
      const settled = { ...previous.manifest.collector.settled }
      for (const source of ['rest-events', 'rest-search', 'gharchive'] as const) {
        if (update.settled?.[source]?.length && !result.conflictSources.has(source)) {
          settled[source] = unionRanges([...(settled[source] ?? []), ...update.settled[source]])
        }
      }
      const recentFrom = previous.manifest.collector.recentFrom ?? update.recentFrom ?? null
      const collector = { recentFrom, settled, exclusions: [...exclusions].sort() }
      const window = update.window ?? previous.manifest.window
      const recentThrough = recentFrom && update.recentEligible
        ? consultationThrough(recentFrom, update.recentEligible, settled)
        : previous.manifest.recentThrough
      const activeById = new Map(result.events.map(event => [event.id, event]))
      const accepted = (event: TimelineEvent) => {
        const matches = (active: TimelineEvent) => sameAction(actionIdentity(active), actionIdentity(event)) &&
          !resourceConflicts(active, event)
        const exact = activeById.get(event.id)
        if (exact && matches(exact)) return exact
        const equivalents = result.events.filter(matches)
        return equivalents.length === 1 ? equivalents[0] : undefined
      }
      const associate = (event: TimelineEvent) => {
        const active = accepted(event)
        return active ? { ...withRepositoryId(event, active.repository.id), id: active.id } : undefined
      }
      const captures = (update.captures ?? []).map(capture => {
        const events = capture.events.flatMap(event => {
          if (!eligible(event)) return [event]
          const associated = associate(event)
          return associated ? [associated] : []
        })
        return { ...capture, events, ...(events.length < capture.events.length ? { retryable: true } : {}),
          ...(capture.events.some(event => !eligible(event)) ? { suppressed: true } : {}) }
      })
      const previousSources = previous.sources.map(capture => ({
        ...capture, events: capture.events.map(event => eligible(event) ? associate(event) ?? event : event),
      }))
      const sourceIndexes = captures.length || serialize(previousSources.map(capture => capture.events)) !== serialize(previous.sources.map(capture => capture.events))
        ? this.sourceStore.stage(previousSources, captures) : previous.manifest.sourceIndexes
      this.sourceStore.read(sourceIndexes)
      const legacySources = { ...previous.manifest.legacySources }
      const legacyAttempts = { ...previous.manifest.legacyAttempts }
      for (const event of previous.events) {
        const active = accepted(event)
        if (!active || active.id === event.id) continue
        const old = logicalHash(event.id)
        const key = logicalHash(active.id)
        if (legacySources[old] !== undefined) {
          if (legacySources[key] === undefined || legacySources[old] === 'recovered' ||
              legacySources[key] === 'missing' && legacySources[old] === 'unavailable') legacySources[key] = legacySources[old]
          delete legacySources[old]
        }
        if (legacyAttempts[old] !== undefined) {
          if (!legacyAttempts[key] || legacyAttempts[old] > legacyAttempts[key]) legacyAttempts[key] = legacyAttempts[old]
          delete legacyAttempts[old]
        }
      }
      for (const [key, status] of Object.entries(update.legacySources ?? {})) {
        if (legacySources[key] === 'missing') legacySources[key] = status
      }
      for (const capture of captures) {
        for (const event of capture.events) {
          const key = logicalHash(event.id)
          if (eligible(event) && legacySources[key] !== undefined) legacySources[key] = 'recovered'
        }
      }
      for (const [key, timestamp] of Object.entries(update.legacyAttempts ?? {})) {
        if (!legacyAttempts[key] || timestamp > legacyAttempts[key]) legacyAttempts[key] = timestamp
      }
      for (const key of Object.keys(legacyAttempts)) {
        if (legacySources[key] !== 'missing') delete legacyAttempts[key]
      }
      const context = this.nextContext(previous, update, captures, result.events, accepted)
      let legacyRecovery = previous.manifest.legacyRecovery
      if (update.recoveryConsultation) {
        const { source, day, complete } = update.recoveryConsultation
        const range = { from: day, to: day }
        const recovered = { ...legacyRecovery?.settled }
        const pending = { ...legacyRecovery?.pending }
        if (complete && !result.conflictSources.has(source)) {
          recovered[source] = unionRanges([...(recovered[source] ?? []), range])
          const remaining = (pending[source] ?? []).flatMap(item => missingRanges(item, [range]))
          if (remaining.length) pending[source] = remaining
          else delete pending[source]
        } else if (missingRanges(range, recovered[source]).length) {
          pending[source] = unionRanges([...(pending[source] ?? []), range])
        }
        legacyRecovery = { settled: recovered, pending }
      }
      const next = { ...previous.manifest, collector, months, gaps, window, recentThrough, sourceIndexes, legacySources, legacyAttempts, ...(legacyRecovery ? { legacyRecovery } : {}), analysisExclusions: [...analysisExclusions].sort(), ...(context ? { context } : {}) }
      const unchanged = serialize(next) === serialize(previous.manifest)
      const manifest = storageSchema.parse({ ...next, lastUpdated: unchanged || update.successful === false ? previous.manifest.lastUpdated : this.clock() })
      checkpoint?.('staged')
      if (!unchanged) atomicWrite(this.manifestPath, serialize(manifest))
      checkpoint?.('committed')
      this.prune(manifest)
      return { ...this.readUnlocked(true), conflicts: result.conflicts }
    })
  }

  // Context outcomes follow logical IDs like legacy status; a capture or an
  // unavailable outcome settles a pending event.
  private nextContext(previous: Snapshot, update: Update, captures: Capture[], active: TimelineEvent[],
    accepted: (event: TimelineEvent) => TimelineEvent | undefined): StorageManifest['context'] {
    const old = previous.manifest.context
    if (!old && !update.context) return undefined
    const pending = new Set(old?.pending ?? [])
    const unavailable = { ...old?.unavailable }
    const repositories = { ...old?.repositories }
    const pendingRepositories = new Set(old?.pendingRepositories ?? [])
    for (const event of previous.events) {
      const current = accepted(event)
      if (!current || current.id === event.id) continue
      const [from, to] = [logicalHash(event.id), logicalHash(current.id)]
      if (pending.delete(from)) pending.add(to)
      if (unavailable[from] !== undefined) {
        unavailable[to] ??= unavailable[from]
        delete unavailable[from]
      }
    }
    for (const key of update.context?.pending ?? []) pending.add(key)
    for (const [key, timestamp] of Object.entries(update.context?.unavailable ?? {})) unavailable[key] ??= timestamp
    Object.assign(repositories, update.context?.repositories)
    for (const capture of captures) capture.events.forEach(event => pending.delete(logicalHash(event.id)))
    const activeKeys = new Set(active.map(event => logicalHash(event.id)))
    for (const key of [...pending]) if (unavailable[key] !== undefined || !activeKeys.has(key)) pending.delete(key)
    for (const key of update.context?.pendingRepositories ?? []) pendingRepositories.add(key)
    for (const key of update.context?.settledRepositories ?? []) pendingRepositories.delete(key)
    const activeRepositories = new Set(active.map(event => repositoryHash(event.repository)))
    for (const key of [...pendingRepositories]) if (!activeRepositories.has(key)) pendingRepositories.delete(key)
    const sorted = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => compareText(a, b)))
    return {
      pending: [...pending].sort(), unavailable: sorted(unavailable), repositories: sorted(repositories),
      ...(pendingRepositories.size ? { pendingRepositories: [...pendingRepositories].sort() } : {}),
    }
  }

  rebuild(): Snapshot {
    return this.update({ rebuild: true })
  }

  export(period: { from: string; to: string }) {
    return this.locked(() => exportEvidence(this.readUnlocked(true), period))
  }

  private project(snapshot: Snapshot): Map<string, string> {
    const { lastUpdated, window, recentThrough } = snapshot.manifest
    const files = new Map<string, string>()
    const months: Manifest['months'] = []
    const context = new ContextIndex(snapshot.sources, snapshot.manifest.context)
    const projected: TimelineEvent[] = []
    for (const entry of snapshot.manifest.months) {
      const period = parsePeriod(new URLSearchParams({ month: entry.month }), '')
      const from = window.from && window.from > period.from ? window.from : period.from
      const to = window.through && window.through < period.to ? window.through : period.to
      if (from > to) continue
      const coverage = entry.coverage.filter(record => record.from <= to && record.to >= from).map(record => ({
        ...record, from: record.from < from ? from : record.from, to: record.to > to ? to : record.to,
      }))
      const canonical = monthlySchema.parse(JSON.parse(readFileSync(join(this.objectsPath, entry.digest + '.json'), 'utf8')))
      const events = canonical.events.filter(event => event.localDate >= from && event.localDate <= to)
      if ((from !== period.from || to !== period.to) && !events.length && !coverage.length) continue
      projected.push(...events)
      const details = events.flatMap(event => context.detail(event) ?? []).sort((a, b) => compareText(a.id, b.id))
      const flagged = new Set(details.map(detail => detail.id))
      const rows: PublicEvent[] = events.map(event => flagged.has(event.id) ? { ...event, details: true } : event)
      const bytes = serialize(publicMonthlySchema.parse({ version: publicVersion, month: entry.month, events: rows }))
      files.set(entry.filename, bytes)
      let detailEntry: Manifest['months'][number]['details']
      if (details.length) {
        const filename = detailFilename(entry.month)
        const detailBytes = serialize(detailFileSchema.parse({ version: publicVersion, month: entry.month, details }))
        files.set(filename, detailBytes)
        detailEntry = { filename, digest: digest(detailBytes), count: details.length }
      }
      months.push({ ...entry, count: events.length, coverage, digest: digest(bytes), ...(detailEntry ? { details: detailEntry } : {}) })
    }
    let repositories: Manifest['repositories'] = null
    if (projected.length) {
      const bytes = serialize(repositoryFileSchema.parse({ version: publicVersion, repositories: context.repositories(projected) }))
      files.set(repositoriesFilename, bytes)
      repositories = { filename: repositoriesFilename, digest: digest(bytes) }
    }
    const gaps = months.some(month => month.coverage.some(record => record.reasons.includes('identity-conflict')))
      ? ['Unresolved event identity conflict'] : []
    const manifest = manifestSchema.parse({ version: publicVersion, lastUpdated, window, recentThrough, months, gaps, repositories })
    files.set('manifest.json', serialize(manifest))
    return files
  }

  validatePublic(target = 'docs/public/data'): string {
    return this.locked(() => {
      const files = this.project(this.readUnlocked(true))
      const visit = (directory: string, prefix = '') => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
          const name = prefix + entry.name
          const path = join(directory, entry.name)
          if (entry.isDirectory() && [...files.keys()].some(file => file.startsWith(name + '/'))) visit(path, name + '/')
          else if (!entry.isFile() || !files.has(name)) throw new Error('Unexpected public data asset: ' + name)
        }
      }
      visit(target)
      for (const [name, bytes] of files) {
        if (!readFileSync(join(target, name)).equals(Buffer.from(bytes))) throw new Error('Public data differs from active snapshot: ' + name)
      }
      return digest(files.get('manifest.json')!)
    })
  }

  prepare(target = 'docs/public/data'): Snapshot {
    return this.locked(() => {
      const snapshot = this.readUnlocked()
      this.prune(snapshot.manifest)
      const staging = target + '.' + randomUUID() + '.tmp'
      try {
        for (const [name, bytes] of this.project(snapshot)) atomicWrite(join(staging, name), bytes)
        rmSync(target, { recursive: true, force: true })
        renameSync(staging, target)
      } finally {
        rmSync(staging, { recursive: true, force: true })
      }
      return snapshot
    })
  }
}
