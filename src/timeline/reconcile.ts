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

export function reconcile(previous: TimelineEvent[], incoming: TimelineEvent[], preserveExisting = false): { events: TimelineEvent[]; conflicts: string[]; conflictSources: Set<Source> } {
  const events = new Map<string, TimelineEvent>()
  const numericEvidence = new Map<string, TimelineEvent[]>()
  for (const event of [...previous, ...incoming]) {
    if (event.repository.id === undefined) continue
    for (const key of identityKeys(event)) {
      const entries = numericEvidence.get(key) ?? []
      entries.push(event)
      numericEvidence.set(key, entries)
    }
  }
  const ambiguous = (event: TimelineEvent) => {
    if (event.repository.id !== undefined) return false
    const identity = actionIdentity(event)
    const candidates = identityKeys(event).flatMap(key => numericEvidence.get(key) ?? [])
      .filter(candidate => sameAction(actionIdentity(candidate), identity) && !resourceConflicts(candidate, event))
    return new Set(candidates.map(candidate => candidate.repository.id)).size > 1
  }
  const previousItems = new Set(previous)
  const index = new Map<string, Set<string>>()
  const conflicts: string[] = []
  const conflictSources = new Set<Source>()
  for (const item of [...previous, ...incoming]) {
    const event = eventSchema.parse(item)
    const key = logicalId(event)
    const identity = actionIdentity(event)
    const candidates = [...new Set(identityKeys(event).flatMap(key => [...(index.get(key) ?? [])]))]
      .map(id => events.get(id)!)
    if (event.repository.id !== undefined && candidates.some(old => ambiguous(old) && sameAction(actionIdentity(old), identity))) {
      event.sourceRefs.forEach(ref => conflictSources.add(ref.source))
    }
    const related = candidates.filter(old => event.repository.id === undefined || !ambiguous(old))
    const unassigned = ambiguous(event)
    if (unassigned) {
      conflicts.push(key)
      event.sourceRefs.forEach(ref => conflictSources.add(ref.source))
      if (!previousItems.has(item)) continue
    }
    const existing = related.filter(old => (!unassigned || old.repository.id === undefined) && (old.id === key || sameOfficial(actionIdentity(old), identity) || sameAction(actionIdentity(old), identity)))
    const unresolved = !unassigned && existing.length === 0 && related.some(old => sameNamedResource(actionIdentity(old), identity))
    const conflict = unresolved || existing.length > 1 || existing.some(old =>
      resourceConflicts(old, event) || numericConflict(actionIdentity(old), identity) ||
      (old.repository.id === undefined || event.repository.id === undefined) && !sameAction(actionIdentity(old), identity))
    if (conflict) {
      conflicts.push(key)
      event.sourceRefs.forEach(ref => conflictSources.add(ref.source))
      if (!previousItems.has(item) || events.has(key)) continue
    }
    const old = conflict ? undefined : existing[0]
    const chosen = old && (preserveExisting || authority(old) > authority(event)) ? old : event
    const resolved = withRepositoryId(chosen, old?.repository.id ?? event.repository.id)
    const canonical = logicalId(resolved)
    if (old) {
      events.delete(old.id)
      for (const key of identityKeys(old)) index.get(key)?.delete(old.id)
    }
    const refs = [...(old?.sourceRefs ?? []), ...event.sourceRefs]
    const sourceRefs = [...new Map(refs.map(ref => [ref.source + ':' + ref.id, ref])).values()]
      .sort((a, b) => compareText(a.source + ':' + a.id, b.source + ':' + b.id))
    const result = { ...resolved, id: canonical, sourceRefs }
    events.set(canonical, result)
    for (const key of identityKeys(result)) {
      const aliases = index.get(key) ?? new Set<string>()
      aliases.add(canonical)
      index.set(key, aliases)
    }
  }
  return { events: [...events.values()].sort(compareEvents), conflicts, conflictSources }
}
