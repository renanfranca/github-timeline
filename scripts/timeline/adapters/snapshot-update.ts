import { serialize } from '../../../src/timeline/dataset'
import type { Source, TimelineEvent } from '../../../src/timeline/events'
import { reconcile } from '../../../src/timeline/reconcile'
import type { Reconciled } from '../../../src/timeline/reconcile-ledger'
import { consultationThrough, unionRanges, type Settled } from '../day-progress'

import { CaptureAssociation, stageCaptures } from './snapshot-captures'
import { nextContext } from './snapshot-context'
import { mergeMonthCoverages } from './snapshot-coverage'
import { resolveExclusions, type ExclusionLedger } from './snapshot-exclusions'
import { stageMonths } from './snapshot-months'
import {
  storageSchema,
  type Snapshot,
  type StorageManifest,
  type Update,
} from './snapshot-schema'
import type { SourceStore } from './source-store'

type Transition = {
  previous: Snapshot
  update: Update
  objectsPath: string
  sourceStore: SourceStore
  clock: () => string
}
type PreparedUpdate = {
  manifest: StorageManifest
  unchanged: boolean
  conflicts: string[]
}

const sources: Source[] = ['rest-events', 'rest-search', 'gharchive']
const conflictGap = 'Unresolved event identity conflict'

function nextSettled(
  { manifest }: Snapshot,
  update: Update,
  conflicting: Set<Source>,
): Settled {
  const settled = { ...manifest.collector.settled }
  for (const source of sources.filter((item) => !conflicting.has(item))) {
    const added = update.settled?.[source]
    if (added?.length)
      settled[source] = unionRanges([...(settled[source] ?? []), ...added])
  }
  return settled
}

function incomingEvents(previous: Snapshot, update: Update): TimelineEvent[] {
  if (!update.rebuild) return update.events ?? []
  return previous.sources.flatMap((capture) => capture.events)
}

function reconcileUpdate(
  { previous, update }: Transition,
  incoming: TimelineEvent[],
  { actions, contested, eligible }: ExclusionLedger,
): Reconciled {
  const { events, manifest } = previous
  const { removeId, rebuild, preserveExisting } = update
  const excluding = actions.size !== manifest.collector.exclusions.length
  if (!incoming.length && !removeId && !excluding) {
    return { events, conflicts: [], conflictSources: new Set() }
  }
  const kept = events.filter(eligible)
  const added = incoming.filter(eligible)
  const result = reconcile(kept, added, rebuild || preserveExisting)
  const conflictSources = new Set([...result.conflictSources, ...contested])
  const ambiguous = contested.size ? ['Ambiguous excluded repository identity'] : []
  const conflicts = [...result.conflicts, ...ambiguous]
  return { events: result.events, conflicts, conflictSources }
}

function nextCollection(
  transition: Transition,
  { events, conflicts, conflictSources }: Reconciled,
  exclusions: Set<string>,
): Pick<StorageManifest, 'collector' | 'months' | 'gaps' | 'recentThrough'> {
  const { previous, update } = transition
  const { collector, gaps, recentThrough } = previous.manifest
  const settled = nextSettled(previous, update, conflictSources)
  const recentFrom = collector.recentFrom ?? update.recentFrom ?? null
  const { recentEligible } = update
  const coverages = mergeMonthCoverages(previous, update, conflictSources)
  const found = conflicts.map(() => conflictGap)
  return {
    collector: { recentFrom, settled, exclusions: [...exclusions].sort() },
    months: stageMonths(transition, events, coverages),
    gaps: [...new Set([...(update.gaps ?? gaps), ...found])].sort(),
    recentThrough:
      recentFrom && recentEligible
        ? consultationThrough(recentFrom, recentEligible, settled)
        : recentThrough,
  }
}

function nextEvidence(
  { previous, update, sourceStore }: Transition,
  active: TimelineEvent[],
  association: CaptureAssociation,
): Pick<StorageManifest, 'sourceIndexes' | 'context'> {
  const { accepted } = association
  const captures = (update.captures ?? []).map((item) => association.incoming(item))
  return {
    sourceIndexes: stageCaptures(previous, captures, association, sourceStore),
    context: nextContext({ previous, update, captures, active, accepted }),
  }
}

// Gives nothing when the update only repeats an earlier removal.
export function prepareSnapshotUpdate(
  transition: Transition,
): PreparedUpdate | undefined {
  const { previous, update, clock } = transition
  const current = previous.manifest
  const incoming = incomingEvents(previous, update)
  const excluded = resolveExclusions(previous, update, incoming)
  if (!excluded) return undefined
  const { actions, eligible } = excluded
  const result = reconcileUpdate(transition, incoming, excluded)
  const { events, conflicts } = result
  const association = new CaptureAssociation(events, eligible)
  const next = {
    ...current,
    ...nextCollection(transition, result, actions),
    window: update.window ?? current.window,
    analysisExclusions: [...excluded.analysis].sort(),
    ...nextEvidence(transition, events, association),
  }
  const unchanged = serialize(next) === serialize(current)
  const lastUpdated =
    unchanged || update.successful === false ? current.lastUpdated : clock()
  const manifest = storageSchema.parse({ ...next, lastUpdated })
  return { manifest, unchanged, conflicts }
}
