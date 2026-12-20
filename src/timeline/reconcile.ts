import { compareEvents, compareText, eventSchema, logicalId, type TimelineEvent, type Source } from './events'

function officialIds(event: TimelineEvent): string[] {
  return event.sourceRefs.filter(ref => ref.source !== 'rest-search' && /^\d+$/.test(ref.id)).map(ref => ref.id)
}

function authority(event: TimelineEvent): number {
  return event.sourceRefs.some(ref => ref.source === 'rest-search') ? 3
    : event.sourceRefs.some(ref => ref.source === 'rest-events') ? 2 : 1
}

function resourceConflicts(first: TimelineEvent, second: TimelineEvent): boolean {
  if (first.type !== second.type) return true
  const firstResource = first.resource as Record<string, unknown>
  const secondResource = second.resource as Record<string, unknown>
  return ['number', 'id', 'sha', 'ref', 'kind'].some(key =>
    firstResource[key] !== undefined && secondResource[key] !== undefined && firstResource[key] !== secondResource[key])
}

export function reconcile(previous: TimelineEvent[], incoming: TimelineEvent[], preserveExisting = false): { events: TimelineEvent[]; conflicts: string[]; conflictSources: Set<Source> } {
  const events = new Map<string, TimelineEvent>()
  const official = new Map<string, string>()
  const conflicts: string[] = []
  const conflictSources = new Set<Source>()
  for (const item of [...previous, ...incoming]) {
    const event = eventSchema.parse(item)
    const key = logicalId(event)
    const matching = new Set([key, ...officialIds(event).map(id => official.get(id)).filter((id): id is string => id !== undefined)])
    const existing = [...matching].map(id => events.get(id)).filter((value): value is TimelineEvent => value !== undefined)
    if (existing.length > 1 || existing.some(old => resourceConflicts(old, event) || (old.repository.id && event.repository.id && old.repository.id !== event.repository.id))) {
      conflicts.push(key)
      event.sourceRefs.forEach(ref => conflictSources.add(ref.source))
      continue
    }
    const old = existing[0]
    const chosen = old && (preserveExisting || authority(old) > authority(event)) ? old : event
    const canonical = logicalId(chosen)
    if (old) events.delete(old.id)
    const refs = [...(old?.sourceRefs ?? []), ...event.sourceRefs]
    const sourceRefs = [...new Map(refs.map(ref => [ref.source + ':' + ref.id, ref])).values()]
      .sort((a, b) => compareText(a.source + ':' + a.id, b.source + ':' + b.id))
    const result = { ...chosen, id: canonical, sourceRefs }
    events.set(canonical, result)
    for (const id of officialIds(result)) official.set(id, canonical)
  }
  return { events: [...events.values()].sort(compareEvents), conflicts, conflictSources }
}
