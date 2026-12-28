import {
  actionIdentity,
  type Source,
  type TimelineEvent,
} from '../../../src/timeline/events'
import { analysisHashes } from '../analysis-export'
import {
  bridgeHashes,
  exclusionHashes,
  logicalHash,
  removalHashes,
  removedIdHash,
} from '../known-events'

import type { Snapshot, Update } from './snapshot-schema'

export class ExclusionLedger {
  readonly actions: Set<string>
  readonly analysis: Set<string>
  readonly contested = new Set<Source>()

  constructor({ collector, analysisExclusions }: Snapshot['manifest']) {
    this.actions = new Set(collector.exclusions)
    this.analysis = new Set(analysisExclusions)
  }

  readonly eligible = (event: TimelineEvent): boolean =>
    !exclusionHashes(event).some((hash) => this.actions.has(hash))

  // Older v4 removals can have source-linked projections but only exact
  // exclusion hashes. Recover their scoped evidence once, when available.
  completeOldRemovals(sources: Snapshot['sources']): void {
    for (const event of sources.flatMap((capture) => capture.events)) {
      const { actions } = this
      const complete = actions.has(removedIdHash(event.id))
      if (!complete && actions.has(logicalHash(event.id))) this.addRemoval(event)
    }
  }

  private addRemoval(event: TimelineEvent): void {
    removalHashes(event).forEach((hash) => this.actions.add(hash))
  }

  remembers(id: string): boolean {
    return this.actions.has(logicalHash(id)) || this.actions.has(removedIdHash(id))
  }

  exclude(event: TimelineEvent): void {
    this.addRemoval(event)
    analysisHashes(event).forEach((hash) => this.analysis.add(hash))
  }

  // An action removed before its repository number was known stays removed in
  // the only numbered repository that brings it.
  bindToRepositories(incoming: TimelineEvent[]): void {
    for (const [hash, candidates] of this.unboundRemovals(incoming)) {
      const repositories = new Set(candidates.map((event) => event.repository.id))
      if (repositories.size > 1) {
        const references = candidates.flatMap((event) => event.sourceRefs)
        references.forEach((reference) => this.contested.add(reference.source))
      } else {
        this.actions.delete(hash)
        candidates.forEach((event) => this.exclude(event))
      }
    }
  }

  private unboundRemovals(incoming: TimelineEvent[]): Map<string, TimelineEvent[]> {
    const unbound = new Map<string, TimelineEvent[]>()
    for (const event of incoming.filter((item) => item.repository.id !== undefined)) {
      const hashes = bridgeHashes(actionIdentity(event), 'provisional')
      for (const hash of hashes.filter((item) => this.actions.has(item))) {
        unbound.set(hash, [...(unbound.get(hash) ?? []), event])
      }
    }
    return unbound
  }
}

// Gives nothing when the action to remove was already removed.
export function resolveExclusions(
  previous: Snapshot,
  { removeId }: Update,
  incoming: TimelineEvent[],
): ExclusionLedger | undefined {
  const ledger = new ExclusionLedger(previous.manifest)
  ledger.completeOldRemovals(previous.sources)
  if (removeId) {
    const selected = previous.events.find((event) => event.id === removeId)
    if (!selected && ledger.remembers(removeId)) return undefined
    if (!selected) {
      throw new Error(
        'Unknown logical event ID; inspect the active monthly data and retry',
      )
    }
    ledger.exclude(selected)
  }
  ledger.bindToRepositories(incoming)
  return ledger
}
