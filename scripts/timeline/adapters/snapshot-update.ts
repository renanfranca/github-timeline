import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { monthlySchema, monthFilename, serialize, type Coverage } from '../../../src/timeline/dataset'
import { actionIdentity, compareText, sameAction, withRepositoryId, type Source, type TimelineEvent } from '../../../src/timeline/events'
import { reconcile, resourceConflicts } from '../../../src/timeline/reconcile'
import { analysisHashes } from '../analysis-export'
import { consultationThrough, unionRanges } from '../day-progress'
import { bridgeHashes, exclusionHashes, logicalHash, removalHashes, removedIdHash } from '../known-events'
import { nextContext } from './snapshot-context'
import { mergeMonthCoverages } from './snapshot-coverage'
import { atomicWrite, digest, storageSchema, type Snapshot, type StorageManifest, type Update } from './snapshot-storage'
import type { SourceStore } from './source-store'

type ExclusionState =
  | { early: true }
  | { early?: false; exclusions: Set<string>; analysisExclusions: Set<string>; bindingConflicts: Set<Source> }

function recoverLegacyExclusions(sources: Snapshot['sources'], exclusions: Set<string>): void {
  // Older v4 removals can have source-linked projections but only exact
  // exclusion hashes. Recover their scoped evidence once, when available.
  for (const capture of sources) {
    for (const event of capture.events) {
      if (exclusions.has(removedIdHash(event.id)) || !exclusions.has(logicalHash(event.id))) continue
      removalHashes(event).forEach(hash => exclusions.add(hash))
    }
  }
}

function bindProvisionalExclusions(
  incoming: TimelineEvent[],
  exclusions: Set<string>,
  analysisExclusions: Set<string>,
): Set<Source> {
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
  return bindingConflicts
}

function resolveExclusions(previous: Snapshot, update: Update, incoming: TimelineEvent[]): ExclusionState {
  const exclusions = new Set(previous.manifest.collector.exclusions)
  const analysisExclusions = new Set(previous.manifest.analysisExclusions)
  recoverLegacyExclusions(previous.sources, exclusions)
  if (update.removeId) {
    const selected = previous.events.find(event => event.id === update.removeId)
    if (!selected) {
      if (exclusions.has(logicalHash(update.removeId)) || exclusions.has(removedIdHash(update.removeId))) return { early: true }
      throw new Error('Unknown logical event ID; inspect the active monthly data and retry')
    }
    removalHashes(selected).forEach(hash => exclusions.add(hash))
    analysisHashes(selected).forEach(hash => analysisExclusions.add(hash))
  }
  const bindingConflicts = bindProvisionalExclusions(incoming, exclusions, analysisExclusions)
  return { exclusions, analysisExclusions, bindingConflicts }
}

function groupByMonth(events: TimelineEvent[]): Map<string, TimelineEvent[]> {
  const groups = new Map<string, TimelineEvent[]>()
  for (const event of events) {
    const month = event.localDate.slice(0, 7)
    const group = groups.get(month) ?? []
    group.push(event)
    groups.set(month, group)
  }
  return groups
}

function stageMonthlyObjects(input: {
  previous: Snapshot
  active: TimelineEvent[]
  coverages: Map<string, Coverage[]>
  objectsPath: string
}): StorageManifest['months'] {
  const previousGroups = groupByMonth(input.previous.events)
  const previousEntries = new Map(input.previous.manifest.months.map(entry => [entry.month, entry]))
  const groups = groupByMonth(input.active)
  return [...new Set([...input.coverages.keys(), ...groups.keys()])].sort().reverse().map(month => {
    const events = groups.get(month) ?? []
    const old = previousEntries.get(month)
    let hash: string
    if (old && serialize(previousGroups.get(month) ?? []) === serialize(events)) hash = old.digest
    else {
      const data = serialize(monthlySchema.parse({ version: 1, month, events }))
      hash = digest(data)
      const file = join(input.objectsPath, hash + '.json')
      if (!existsSync(file)) atomicWrite(file, data)
    }
    const coverage = (input.coverages.get(month) ?? []).sort((a, b) => compareText(a.source + a.from + a.to, b.source + b.from + b.to))
    return { month, filename: monthFilename(month), digest: hash, count: events.length, coverage }
  })
}

function nextSettled(previous: Snapshot, update: Update, conflictSources: Set<Source>) {
  const settled = { ...previous.manifest.collector.settled }
  for (const source of ['rest-events', 'rest-search', 'gharchive'] as const) {
    if (update.settled?.[source]?.length && !conflictSources.has(source)) {
      settled[source] = unionRanges([...(settled[source] ?? []), ...update.settled[source]])
    }
  }
  return settled
}

function stageSourceCaptures(input: {
  previous: Snapshot
  update: Update
  active: TimelineEvent[]
  eligible: (event: TimelineEvent) => boolean
  sourceStore: SourceStore
}) {
  const activeById = new Map(input.active.map(event => [event.id, event]))
  const accepted = (event: TimelineEvent) => {
    const matches = (active: TimelineEvent) => sameAction(actionIdentity(active), actionIdentity(event)) &&
      !resourceConflicts(active, event)
    const exact = activeById.get(event.id)
    if (exact && matches(exact)) return exact
    const equivalents = input.active.filter(matches)
    return equivalents.length === 1 ? equivalents[0] : undefined
  }
  const associate = (event: TimelineEvent) => {
    const active = accepted(event)
    return active ? { ...withRepositoryId(event, active.repository.id), id: active.id } : undefined
  }
  const captures = (input.update.captures ?? []).map(capture => {
    const events = capture.events.flatMap(event => {
      if (!input.eligible(event)) return [event]
      const associated = associate(event)
      return associated ? [associated] : []
    })
    return {
      ...capture, events,
      ...(events.length < capture.events.length ? { retryable: true } : {}),
      ...(capture.events.some(event => !input.eligible(event)) ? { suppressed: true } : {}),
    }
  })
  const previousSources = input.previous.sources.map(capture => ({
    ...capture, events: capture.events.map(event => input.eligible(event) ? associate(event) ?? event : event),
  }))
  const sourceIndexes = captures.length || serialize(previousSources.map(capture => capture.events)) !== serialize(input.previous.sources.map(capture => capture.events))
    ? input.sourceStore.stage(previousSources, captures) : input.previous.manifest.sourceIndexes
  input.sourceStore.read(sourceIndexes)
  return { captures, sourceIndexes, accepted }
}

export function prepareSnapshotUpdate(input: {
  previous: Snapshot
  update: Update
  objectsPath: string
  sourceStore: SourceStore
  clock: () => string
}): { early: true } | { manifest: StorageManifest; unchanged: boolean; conflicts: string[] } {
  const { previous, update, objectsPath, sourceStore, clock } = input
  const incoming = update.rebuild ? previous.sources.flatMap(capture => capture.events) : update.events ?? []
  const excluded = resolveExclusions(previous, update, incoming)
  if (excluded.early) return { early: true }
  const { exclusions, analysisExclusions, bindingConflicts } = excluded
  const eligible = (event: TimelineEvent) => !exclusionHashes(event).some(hash => exclusions.has(hash))
  const result = incoming.length || update.removeId || exclusions.size !== previous.manifest.collector.exclusions.length
    ? reconcile(previous.events.filter(eligible), incoming.filter(eligible), update.rebuild || update.preserveExisting)
    : { events: previous.events, conflicts: [], conflictSources: new Set<Source>() }
  if (bindingConflicts.size) {
    result.conflicts.push('Ambiguous excluded repository identity')
    bindingConflicts.forEach(source => result.conflictSources.add(source))
  }
  const coverages = mergeMonthCoverages(previous, update, result.conflictSources)
  const months = stageMonthlyObjects({ previous, active: result.events, coverages, objectsPath })
  const gaps = [...new Set([...(update.gaps ?? previous.manifest.gaps), ...result.conflicts.map(() => 'Unresolved event identity conflict')])].sort()
  const settled = nextSettled(previous, update, result.conflictSources)
  const recentFrom = previous.manifest.collector.recentFrom ?? update.recentFrom ?? null
  const collector = { recentFrom, settled, exclusions: [...exclusions].sort() }
  const window = update.window ?? previous.manifest.window
  const recentThrough = recentFrom && update.recentEligible ? consultationThrough(recentFrom, update.recentEligible, settled) : previous.manifest.recentThrough
  const staged = stageSourceCaptures({ previous, update, active: result.events, eligible, sourceStore })
  const context = nextContext({ previous, update, captures: staged.captures, active: result.events, accepted: staged.accepted })
  const next = { ...previous.manifest, collector, months, gaps, window, recentThrough, sourceIndexes: staged.sourceIndexes, analysisExclusions: [...analysisExclusions].sort(), ...(context ? { context } : {}) }
  const unchanged = serialize(next) === serialize(previous.manifest)
  const manifest = storageSchema.parse({ ...next, lastUpdated: unchanged || update.successful === false ? previous.manifest.lastUpdated : clock() })
  return { manifest, unchanged, conflicts: result.conflicts }
}
