import {
  actionIdentity,
  eventSchema,
  logicalId,
  numericConflict,
  sameAction,
  sameNamedResource,
  sameOfficial,
  type ActionIdentity,
  type EventType,
  type TimelineEvent,
} from './events'
import { identityKeys, ReconciliationLedger, type Reconciled } from './reconcile-ledger'

const resourceConflictKeys = ['number', 'id', 'sha', 'ref', 'kind', 'before', 'head']

export function resourceConflicts(
  first: TimelineEvent,
  second: { type: EventType; resource?: Record<string, unknown> },
): boolean {
  if (first.type !== second.type) return true
  const firstResource = first.resource as Record<string, unknown>
  const secondResource = second.resource ?? {}
  return resourceConflictKeys.some(
    (key) =>
      firstResource[key] !== undefined &&
      secondResource[key] !== undefined &&
      firstResource[key] !== secondResource[key],
  )
}

function addEvidence(index: Map<string, TimelineEvent[]>, event: TimelineEvent): void {
  for (const key of identityKeys(event)) {
    const entries = index.get(key) ?? []
    entries.push(event)
    index.set(key, entries)
  }
}

function indexNumericEvidence(items: TimelineEvent[]): Map<string, TimelineEvent[]> {
  const numericEvidence = new Map<string, TimelineEvent[]>()
  for (const event of items.filter((item) => item.repository.id !== undefined)) {
    addEvidence(numericEvidence, event)
  }
  return numericEvidence
}

function ambiguityCheck(
  numericEvidence: Map<string, TimelineEvent[]>,
): (event: TimelineEvent) => boolean {
  return (event) => {
    if (event.repository.id !== undefined) return false
    const identity = actionIdentity(event)
    const candidates = identityKeys(event)
      .flatMap((key) => numericEvidence.get(key) ?? [])
      .filter(
        (candidate) =>
          sameAction(actionIdentity(candidate), identity) &&
          !resourceConflicts(candidate, event),
      )
    return new Set(candidates.map((candidate) => candidate.repository.id)).size > 1
  }
}

function matchingCandidates(
  related: TimelineEvent[],
  event: TimelineEvent,
  unassigned: boolean,
): TimelineEvent[] {
  const key = logicalId(event)
  const identity = actionIdentity(event)
  return related.filter(
    (old) =>
      (!unassigned || old.repository.id === undefined) &&
      (old.id === key ||
        sameOfficial(actionIdentity(old), identity) ||
        sameAction(actionIdentity(old), identity)),
  )
}

function hasEventConflict(
  old: TimelineEvent,
  event: TimelineEvent,
  identity: ActionIdentity,
): boolean {
  const oneSided = old.repository.id === undefined || event.repository.id === undefined
  return (
    resourceConflicts(old, event) ||
    numericConflict(actionIdentity(old), identity) ||
    (oneSided && !sameAction(actionIdentity(old), identity))
  )
}

function conflicting(
  related: TimelineEvent[],
  existing: TimelineEvent[],
  event: TimelineEvent,
  unassigned: boolean,
): boolean {
  const identity = actionIdentity(event)
  const unresolved =
    !unassigned &&
    existing.length === 0 &&
    related.some((old) => sameNamedResource(actionIdentity(old), identity))
  return (
    unresolved ||
    existing.length > 1 ||
    existing.some((old) => hasEventConflict(old, event, identity))
  )
}

type ReconcileContext = {
  ambiguous: (event: TimelineEvent) => boolean
  previousItems: Set<TimelineEvent>
  ledger: ReconciliationLedger
  preserveExisting: boolean
}

function reconcileItem(item: TimelineEvent, context: ReconcileContext): void {
  const { ambiguous, previousItems, ledger, preserveExisting } = context
  const event = eventSchema.parse(item)
  const key = logicalId(event)
  const identity = actionIdentity(event)
  const candidates = ledger.candidates(event)
  const collidesWithAmbiguous =
    event.repository.id !== undefined &&
    candidates.some((old) => ambiguous(old) && sameAction(actionIdentity(old), identity))
  if (collidesWithAmbiguous) ledger.flag(event)
  const related = candidates.filter(
    (old) => event.repository.id === undefined || !ambiguous(old),
  )
  const unassigned = ambiguous(event)
  if (unassigned) {
    ledger.conflict(key, event)
    if (!previousItems.has(item)) return
  }
  const existing = matchingCandidates(related, event, unassigned)
  const conflict = conflicting(related, existing, event, unassigned)
  if (conflict) {
    ledger.conflict(key, event)
    if (!previousItems.has(item) || ledger.events.has(key)) return
  }
  ledger.record(conflict ? undefined : existing[0], event, preserveExisting)
}

export function reconcile(
  previous: TimelineEvent[],
  incoming: TimelineEvent[],
  preserveExisting = false,
): Reconciled {
  const items = [...previous, ...incoming]
  const context: ReconcileContext = {
    ambiguous: ambiguityCheck(indexNumericEvidence(items)),
    previousItems: new Set(previous),
    ledger: new ReconciliationLedger(),
    preserveExisting,
  }
  for (const item of items) reconcileItem(item, context)
  return context.ledger.outcome()
}
