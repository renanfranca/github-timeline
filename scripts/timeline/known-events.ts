import {
  actionIdentity,
  compareText,
  logicalId,
  participantsAgree,
  sameAction,
  sameOfficial,
  type ActionIdentity,
  type EventType,
  type TimelineEvent,
} from '../../src/timeline/events'
import { reconcile, resourceConflicts } from '../../src/timeline/reconcile'

import { exactHashes, identityHashes } from './action-hashes'

export {
  bridgeHashes,
  exclusionHashes,
  logicalHash,
  removalHashes,
  removedIdHash,
} from './action-hashes'

type SourceRef = TimelineEvent['sourceRefs'][number]
export type Candidate = {
  repository: TimelineEvent['repository']
  type: EventType
  resourceKey?: string
  resource?: Record<string, unknown>
  ref: SourceRef
  actorId?: number
  authorId?: number
  timestamp?: string
}

function candidateId({ repository, type, resourceKey, ref }: Candidate): string {
  if (resourceKey === undefined) return 'event:' + ref.id
  const owner = repository.id ?? repository.name.toLowerCase()
  return `repo:${owner}:${type}:${resourceKey}`
}

function candidateIdentity(candidate: Candidate): ActionIdentity {
  return { ...candidate, sourceRefs: [candidate.ref] }
}

function withSource(event: TimelineEvent, ref: SourceRef): TimelineEvent {
  const byKey = new Map(
    [...event.sourceRefs, ref].map((item) => [`${item.source}:${item.id}`, item]),
  )
  const sourceRefs = [...byKey]
    .sort(([first], [second]) => compareText(first, second))
    .map(([, item]) => item)
  return { ...event, sourceRefs }
}

function ownedBy(
  event: TimelineEvent,
  id: number | undefined,
  ref: SourceRef,
): TimelineEvent {
  const repository = { name: event.repository.name, id }
  const projected = { ...event, repository, sourceRefs: [ref] }
  return { ...projected, id: logicalId(projected) }
}

export class KnownEvents {
  private readonly events = new Map<string, TimelineEvent>()
  readonly completedPushes = new Set<string>()
  suppressed = false

  constructor(
    events: TimelineEvent[] = [],
    private readonly exclusions?: readonly string[],
  ) {
    for (const event of events) this.events.set(logicalId(event), event)
  }

  excluded(candidate: Candidate): boolean {
    const identity = candidateIdentity(candidate)
    // A newly observed numeric identity must reach the atomic snapshot update
    // before a provisional exclusion can become bound to that repository.
    const hashesOf = candidate.repository.id === undefined ? identityHashes : exactHashes
    const hashes = hashesOf(identity, candidateId(candidate))
    const excluded = hashes.some((hash) => this.exclusions?.includes(hash))
    this.suppressed ||= excluded
    return excluded
  }

  add(events: TimelineEvent[]): void {
    for (const event of events) {
      const related = this.relatedTo(event)
      const result = reconcile(related, [event], true)
      if (result.conflicts.length) continue
      related.forEach((old) => this.events.delete(old.id))
      result.events.forEach((accepted) => this.events.set(accepted.id, accepted))
    }
  }

  find(candidate: Candidate): TimelineEvent | undefined {
    const { repository, ref } = candidate
    const event = this.soleMatch(candidate)
    if (!event) return undefined
    if (event.repository.id !== repository.id) return ownedBy(event, repository.id, ref)
    return withSource(event, ref)
  }

  private relatedTo(event: TimelineEvent): TimelineEvent[] {
    const identity = actionIdentity(event)
    return [...this.events.values()].filter((old) => {
      const accepted = actionIdentity(old)
      return (
        old.id === event.id ||
        sameOfficial(accepted, identity) ||
        sameAction(accepted, identity)
      )
    })
  }

  private soleMatch(candidate: Candidate): TimelineEvent | undefined {
    const identity = candidateIdentity(candidate)
    const events = [...this.events.values()]
    const matches = events.filter((event) => {
      const accepted = actionIdentity(event)
      return (
        participantsAgree(accepted, identity) &&
        sameAction(accepted, identity) &&
        !resourceConflicts(event, candidate)
      )
    })
    if (matches.length !== 1) return undefined
    const [event] = matches
    const claimedByAnother = events.some(
      (other) => other.id !== event.id && sameOfficial(actionIdentity(other), identity),
    )
    return claimedByAnother ? undefined : event
  }
}
