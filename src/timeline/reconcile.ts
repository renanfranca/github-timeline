import { compareEvents, compareText, eventSchema, logicalId, actionIdentity, sameAction, sameOfficial, sameNamedResource, officialIds, numericConflict, withRepositoryId, type TimelineEvent, type EventType, type Source } from './events'

function authority(event: TimelineEvent): number {
  return event.sourceRefs.some(ref => ref.source === 'rest-search') ? 3
    : event.sourceRefs.some(ref => ref.source === 'rest-events') ? 2 : 1
}

export function resourceConflicts(first: TimelineEvent, second: { type: EventType; resource?: Record<string, unknown> }): boolean {
  if (first.type !== second.type) return true
  const firstResource = first.resource as Record<string, unknown>
  const secondResource = second.resource ?? {}
  return ['number', 'id', 'sha', 'ref', 'kind', 'before', 'head'].some(key =>
    firstResource[key] !== undefined && secondResource[key] !== undefined && firstResource[key] !== secondResource[key])
}

function identityKeys(event: TimelineEvent): string[] {
  const identity = actionIdentity(event)
  return [logicalId(event), ...officialIds(identity).map(id => 'official:' + id),
    ...(identity.resourceKey !== undefined ? ['name:' + event.repository.name.toLowerCase() + ':' + event.type + ':' + identity.resourceKey] : [])]
}

type Reconciled = { events: TimelineEvent[]; conflicts: string[]; conflictSources: Set<Source> }

function indexNumericEvidence(items: TimelineEvent[]): Map<string, TimelineEvent[]> {
  const numericEvidence = new Map<string, TimelineEvent[]>()
  for (const event of items) {
    if (event.repository.id === undefined) continue
    for (const key of identityKeys(event)) {
      const entries = numericEvidence.get(key) ?? []
      entries.push(event)
      numericEvidence.set(key, entries)
    }
  }
  return numericEvidence
}

function ambiguityCheck(numericEvidence: Map<string, TimelineEvent[]>): (event: TimelineEvent) => boolean {
  return event => {
    if (event.repository.id !== undefined) return false
    const identity = actionIdentity(event)
    const candidates = identityKeys(event).flatMap(key => numericEvidence.get(key) ?? [])
      .filter(candidate => sameAction(actionIdentity(candidate), identity) && !resourceConflicts(candidate, event))
    return new Set(candidates.map(candidate => candidate.repository.id)).size > 1
  }
}

function matchingCandidates(related: TimelineEvent[], event: TimelineEvent, unassigned: boolean): TimelineEvent[] {
  const key = logicalId(event)
  const identity = actionIdentity(event)
  return related.filter(old => (!unassigned || old.repository.id === undefined) && (old.id === key || sameOfficial(actionIdentity(old), identity) || sameAction(actionIdentity(old), identity)))
}

function conflicting(related: TimelineEvent[], existing: TimelineEvent[], event: TimelineEvent, unassigned: boolean): boolean {
  const identity = actionIdentity(event)
  const unresolved = !unassigned && existing.length === 0 && related.some(old => sameNamedResource(actionIdentity(old), identity))
  return unresolved || existing.length > 1 || existing.some(old =>
    resourceConflicts(old, event) || numericConflict(actionIdentity(old), identity) ||
    (old.repository.id === undefined || event.repository.id === undefined) && !sameAction(actionIdentity(old), identity))
}

function mergedSourceRefs(old: TimelineEvent | undefined, event: TimelineEvent): TimelineEvent['sourceRefs'] {
  const refs = [...(old?.sourceRefs ?? []), ...event.sourceRefs]
  return [...new Map(refs.map(ref => [ref.source + ':' + ref.id, ref])).values()]
    .sort((a, b) => compareText(a.source + ':' + a.id, b.source + ':' + b.id))
}

class Ledger {
  readonly events = new Map<string, TimelineEvent>()
  private readonly index = new Map<string, Set<string>>()
  private readonly conflicts: string[] = []
  private readonly conflictSources = new Set<Source>()

  candidates(event: TimelineEvent): TimelineEvent[] {
    return [...new Set(identityKeys(event).flatMap(key => [...(this.index.get(key) ?? [])]))]
      .map(id => this.events.get(id)!)
  }

  flag(event: TimelineEvent): void {
    event.sourceRefs.forEach(ref => this.conflictSources.add(ref.source))
  }

  conflict(key: string, event: TimelineEvent): void {
    this.conflicts.push(key)
    this.flag(event)
  }

  record(old: TimelineEvent | undefined, event: TimelineEvent, preserveExisting: boolean): void {
    const chosen = old && (preserveExisting || authority(old) > authority(event)) ? old : event
    const resolved = withRepositoryId(chosen, old?.repository.id ?? event.repository.id)
    const canonical = logicalId(resolved)
    if (old) {
      this.events.delete(old.id)
      for (const key of identityKeys(old)) this.index.get(key)?.delete(old.id)
    }
    const result = { ...resolved, id: canonical, sourceRefs: mergedSourceRefs(old, event) }
    this.events.set(canonical, result)
    for (const key of identityKeys(result)) {
      const aliases = this.index.get(key) ?? new Set<string>()
      aliases.add(canonical)
      this.index.set(key, aliases)
    }
  }

  outcome(): Reconciled {
    return { events: [...this.events.values()].sort(compareEvents), conflicts: this.conflicts, conflictSources: this.conflictSources }
  }
}

export function reconcile(previous: TimelineEvent[], incoming: TimelineEvent[], preserveExisting = false): Reconciled {
  const ambiguous = ambiguityCheck(indexNumericEvidence([...previous, ...incoming]))
  const previousItems = new Set(previous)
  const ledger = new Ledger()
  for (const item of [...previous, ...incoming]) {
    const event = eventSchema.parse(item)
    const key = logicalId(event)
    const identity = actionIdentity(event)
    const candidates = ledger.candidates(event)
    if (event.repository.id !== undefined && candidates.some(old => ambiguous(old) && sameAction(actionIdentity(old), identity))) ledger.flag(event)
    const related = candidates.filter(old => event.repository.id === undefined || !ambiguous(old))
    const unassigned = ambiguous(event)
    if (unassigned) {
      ledger.conflict(key, event)
      if (!previousItems.has(item)) continue
    }
    const existing = matchingCandidates(related, event, unassigned)
    const conflict = conflicting(related, existing, event, unassigned)
    if (conflict) {
      ledger.conflict(key, event)
      if (!previousItems.has(item) || ledger.events.has(key)) continue
    }
    ledger.record(conflict ? undefined : existing[0], event, preserveExisting)
  }
  return ledger.outcome()
}
