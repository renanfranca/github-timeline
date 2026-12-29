import {
  actionIdentity,
  logicalId,
  numericConflict,
  sameAction,
  sameNamedResource,
  sameOfficial,
  type ActionIdentity,
  type EventType,
  type TimelineEvent,
} from './events'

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

export function matchingCandidates(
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

export function conflicting(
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
