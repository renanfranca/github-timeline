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

// The keys only narrow the search: whoever looks up an event still compares the identities.
export function identityKeys(event: TimelineEvent): string[] {
  const identity = actionIdentity(event)
  const id = logicalId(event)
  return [id, ...officialIds(identity), identity.resourceKey ?? id]
}

type SourceRef = TimelineEvent['sourceRefs'][number]

function compareRefs(first: SourceRef, second: SourceRef): number {
  return compareText(first.source, second.source) || compareText(first.id, second.id)
}

function mergedSourceRefs(
  old: TimelineEvent | undefined,
  event: TimelineEvent,
): SourceRef[] {
  const refs = [...(old?.sourceRefs ?? []), ...event.sourceRefs].sort(compareRefs)
  return refs.filter(
    (ref, index) => index === 0 || compareRefs(refs[index - 1], ref) !== 0,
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
    for (const key of identityKeys(event)) this.index.get(key)!.delete(event.id)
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
