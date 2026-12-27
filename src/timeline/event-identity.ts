import { Temporal } from '@js-temporal/polyfill'

import { timestampSchema, type EventType } from './event-primitives'
import type { TimelineEvent } from './event-schema'

export function resourceKey(event: TimelineEvent): string | undefined {
  switch (event.type) {
    case 'pr_opened':
    case 'pr_merged':
    case 'issue_opened':
      return String(event.resource.number)
    case 'review':
    case 'review_comment':
    case 'issue_comment':
      return String(event.resource.id)
    case 'commit':
      return event.resource.sha.toLowerCase()
    default:
      return undefined
  }
}

export function logicalId(event: TimelineEvent): string {
  const key = resourceKey(event)
  return key === undefined
    ? event.id
    : `repo:${event.repository.id ?? event.repository.name.toLowerCase()}:${event.type}:${key}`
}

export type ActionIdentity = {
  repository: TimelineEvent['repository']
  type: EventType
  resourceKey?: string
  sourceRefs: TimelineEvent['sourceRefs']
  actorId?: number
  authorId?: number
  timestamp?: string
}

export function actionIdentity(event: TimelineEvent): ActionIdentity {
  return {
    repository: event.repository,
    type: event.type,
    resourceKey: resourceKey(event),
    sourceRefs: event.sourceRefs,
    actorId: event.actor.id,
    authorId:
      event.author?.id ?? (event.type === 'pr_merged' ? undefined : event.actor.id),
    timestamp: event.timestamp,
  }
}

export function officialIds(identity: ActionIdentity): string[] {
  return identity.sourceRefs
    .filter((ref) => ref.source !== 'rest-search' && /^\d+$/.test(ref.id))
    .map((ref) => ref.id)
}

export function sameOfficial(first: ActionIdentity, second: ActionIdentity): boolean {
  return officialIds(first).some((id) => officialIds(second).includes(id))
}

export function numericConflict(first: ActionIdentity, second: ActionIdentity): boolean {
  return (
    first.repository.id !== undefined &&
    second.repository.id !== undefined &&
    first.repository.id !== second.repository.id
  )
}

export function sameNamedResource(
  first: ActionIdentity,
  second: ActionIdentity,
): boolean {
  return (
    first.type === second.type &&
    first.resourceKey !== undefined &&
    first.resourceKey === second.resourceKey &&
    first.repository.name.toLowerCase() === second.repository.name.toLowerCase() &&
    !numericConflict(first, second)
  )
}

export function participantsAgree(
  first: ActionIdentity,
  second: ActionIdentity,
): boolean {
  return (
    (first.actorId === undefined ||
      second.actorId === undefined ||
      first.actorId === second.actorId) &&
    (first.authorId === undefined ||
      second.authorId === undefined ||
      first.authorId === second.authorId)
  )
}

function conflictingResource(first: ActionIdentity, second: ActionIdentity): boolean {
  return (
    first.resourceKey !== undefined &&
    second.resourceKey !== undefined &&
    first.resourceKey !== second.resourceKey
  )
}

function sameInstant(first: ActionIdentity, second: ActionIdentity): boolean {
  const firstParsed = timestampSchema.safeParse(first.timestamp)
  const secondParsed = timestampSchema.safeParse(second.timestamp)
  return (
    firstParsed.success &&
    secondParsed.success &&
    Temporal.Instant.compare(firstParsed.data, secondParsed.data) === 0
  )
}

function bothNameAParticipant(first: ActionIdentity, second: ActionIdentity): boolean {
  return (
    (first.actorId !== undefined && second.actorId !== undefined) ||
    (first.authorId !== undefined && second.authorId !== undefined)
  )
}

function corroboratedByName(first: ActionIdentity, second: ActionIdentity): boolean {
  return (
    sameNamedResource(first, second) &&
    participantsAgree(first, second) &&
    sameInstant(first, second) &&
    bothNameAParticipant(first, second)
  )
}

export function sameAction(first: ActionIdentity, second: ActionIdentity): boolean {
  if (
    first.type !== second.type ||
    numericConflict(first, second) ||
    conflictingResource(first, second)
  ) {
    return false
  }
  if (sameOfficial(first, second)) return true
  if (first.resourceKey === undefined || first.resourceKey !== second.resourceKey) {
    return false
  }
  if (first.repository.id !== undefined && first.repository.id === second.repository.id) {
    return true
  }
  return corroboratedByName(first, second)
}

export function withRepositoryId(
  event: TimelineEvent,
  id: number | undefined,
): TimelineEvent {
  if (id === undefined || id === event.repository.id) return event
  const resolved = { ...event, repository: { ...event.repository, id } }
  return { ...resolved, id: logicalId(resolved) }
}
