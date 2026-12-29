import {
  actionIdentity,
  compareEvents,
  compareText,
  logicalId,
  officialIds,
  withRepositoryId,
  type Source,
  type TimelineEvent,
} from './events'

export type Reconciled = {
  events: TimelineEvent[]
  conflicts: string[]
  conflictSources: Set<Source>
}

function authority(event: TimelineEvent): number {
  if (event.sourceRefs.some((ref) => ref.source === 'rest-search')) return 3
  return event.sourceRefs.some((ref) => ref.source === 'rest-events') ? 2 : 1
}

export function identityKeys(event: TimelineEvent): string[] {
  const identity = actionIdentity(event)
  const official = officialIds(identity).map((id) => 'official:' + id)
  const named =
    identity.resourceKey !== undefined
      ? [
          'name:' +
            event.repository.name.toLowerCase() +
            ':' +
            event.type +
            ':' +
            identity.resourceKey,
        ]
      : []
  return [logicalId(event), ...official, ...named]
}

function mergedSourceRefs(
  old: TimelineEvent | undefined,
  event: TimelineEvent,
): TimelineEvent['sourceRefs'] {
  const refs = [...(old?.sourceRefs ?? []), ...event.sourceRefs]
  return [...new Map(refs.map((ref) => [ref.source + ':' + ref.id, ref])).values()].sort(
    (a, b) => compareText(a.source, b.source) || compareText(a.id, b.id),
  )
}

function preferred(
  old: TimelineEvent | undefined,
  event: TimelineEvent,
  preserveExisting: boolean,
): TimelineEvent {
  return old && (preserveExisting || authority(old) > authority(event)) ? old : event
}

export class ReconciliationLedger {
  readonly events = new Map<string, TimelineEvent>()
  private readonly index = new Map<string, Set<string>>()
  private readonly conflicts: string[] = []
  private readonly conflictSources = new Set<Source>()

  candidates(event: TimelineEvent): TimelineEvent[] {
    const ids = new Set(
      identityKeys(event).flatMap((key) => [...(this.index.get(key) ?? [])]),
    )
    return [...ids].map((id) => this.events.get(id)!)
  }

  flag(event: TimelineEvent): void {
    event.sourceRefs.forEach((ref) => this.conflictSources.add(ref.source))
  }

  conflict(key: string, event: TimelineEvent): void {
    this.conflicts.push(key)
    this.flag(event)
  }

  record(
    old: TimelineEvent | undefined,
    event: TimelineEvent,
    preserveExisting: boolean,
  ): void {
    const chosen = preferred(old, event, preserveExisting)
    const resolved = withRepositoryId(chosen, old?.repository.id ?? event.repository.id)
    const canonical = logicalId(resolved)
    if (old) this.detach(old)
    const result = {
      ...resolved,
      id: canonical,
      sourceRefs: mergedSourceRefs(old, event),
    }
    this.attach(result)
  }

  outcome(): Reconciled {
    return {
      events: [...this.events.values()].sort(compareEvents),
      conflicts: this.conflicts,
      conflictSources: this.conflictSources,
    }
  }

  private detach(event: TimelineEvent): void {
    this.events.delete(event.id)
    for (const key of identityKeys(event)) this.index.get(key)?.delete(event.id)
  }

  private attach(event: TimelineEvent): void {
    this.events.set(event.id, event)
    for (const key of identityKeys(event)) {
      const aliases = this.index.get(key) ?? new Set<string>()
      aliases.add(event.id)
      this.index.set(key, aliases)
    }
  }
}
