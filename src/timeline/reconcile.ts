import {
  actionIdentity,
  eventSchema,
  logicalId,
  sameAction,
  type TimelineEvent,
} from './events'
import { identityKeys, ReconciliationLedger, type Reconciled } from './reconcile-ledger'
import { conflicting, matchingCandidates, resourceConflicts } from './reconcile-matches'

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

type ReconcileContext = {
  ambiguous: (event: TimelineEvent) => boolean
  previousItems: Set<TimelineEvent>
  ledger: ReconciliationLedger
  preserveExisting: boolean
}

function relatedEvents(
  event: TimelineEvent,
  { ambiguous, ledger }: ReconcileContext,
): TimelineEvent[] {
  const candidates = ledger.candidates(event)
  if (event.repository.id === undefined) return candidates
  const identity = actionIdentity(event)
  const collidesWithAmbiguous = candidates.some(
    (old) => ambiguous(old) && sameAction(actionIdentity(old), identity),
  )
  if (collidesWithAmbiguous) ledger.flag(event)
  return candidates.filter((old) => !ambiguous(old))
}

function recordConflict(
  event: TimelineEvent,
  isPrevious: boolean,
  { ledger, preserveExisting }: ReconcileContext,
): void {
  const key = logicalId(event)
  ledger.conflict(key, event)
  if (isPrevious && !ledger.events.has(key)) {
    ledger.record(undefined, event, preserveExisting)
  }
}

function reconcileItem(item: TimelineEvent, context: ReconcileContext): void {
  const { ledger, preserveExisting } = context
  const event = eventSchema.parse(item)
  const isPrevious = context.previousItems.has(item)
  const related = relatedEvents(event, context)
  const unassigned = context.ambiguous(event)
  if (unassigned) ledger.conflict(logicalId(event), event)
  if (unassigned && !isPrevious) return
  const existing = matchingCandidates(related, event, unassigned)
  if (conflicting(related, existing, event, unassigned)) {
    recordConflict(event, isPrevious, context)
  } else ledger.record(existing[0], event, preserveExisting)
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
