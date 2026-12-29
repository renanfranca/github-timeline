import { serialize } from '../../../src/timeline/dataset'
import {
  actionIdentity,
  sameAction,
  withRepositoryId,
  type TimelineEvent,
} from '../../../src/timeline/events'
import { resourceConflicts } from '../../../src/timeline/reconcile-matches'

import type { Snapshot, StorageManifest } from './snapshot-schema'
import type { Capture, SourceStore } from './source-store'

function matches(active: TimelineEvent, event: TimelineEvent): boolean {
  return (
    sameAction(actionIdentity(active), actionIdentity(event)) &&
    !resourceConflicts(active, event)
  )
}

// Links stored records to the active form of the actions they describe.
export class CaptureAssociation {
  private readonly byId: Map<string, TimelineEvent>

  constructor(
    private readonly active: TimelineEvent[],
    private readonly eligible: (event: TimelineEvent) => boolean,
  ) {
    this.byId = new Map(active.map((event) => [event.id, event]))
  }

  readonly accepted = (event: TimelineEvent): TimelineEvent | undefined => {
    const exact = this.byId.get(event.id)
    if (exact && matches(exact, event)) return exact
    const equivalents = this.active.filter((candidate) => matches(candidate, event))
    return equivalents.length === 1 ? equivalents[0] : undefined
  }

  // A removed action stays as it was described.
  private associate(event: TimelineEvent): TimelineEvent | undefined {
    if (!this.eligible(event)) return event
    const active = this.accepted(event)
    if (!active) return undefined
    return { ...withRepositoryId(event, active.repository.id), id: active.id }
  }

  incoming(capture: Capture): Capture {
    const events = capture.events.flatMap((event) => this.associate(event) ?? [])
    const unresolved = events.length < capture.events.length
    const suppressed = !capture.events.every(this.eligible)
    return {
      ...capture,
      events,
      ...(unresolved ? { retryable: true } : {}),
      ...(suppressed ? { suppressed: true } : {}),
    }
  }

  stored<T extends Capture>(capture: T): T {
    const events = capture.events.map((event) => this.associate(event) ?? event)
    return { ...capture, events }
  }
}

function describedEvents(captures: Capture[]): string {
  return serialize(captures.map((capture) => capture.events))
}

export function stageCaptures(
  { sources, manifest }: Snapshot,
  captures: Capture[],
  association: CaptureAssociation,
  sourceStore: SourceStore,
): StorageManifest['sourceIndexes'] {
  const stored = sources.map((capture) => association.stored(capture))
  const unchanged = describedEvents(stored) === describedEvents(sources)
  if (!captures.length && unchanged) return manifest.sourceIndexes
  const indexes = sourceStore.stage(stored, captures)
  // The manifest names the new evidence only after it can be read back.
  sourceStore.read(indexes)
  return indexes
}
