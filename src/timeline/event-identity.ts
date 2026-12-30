import { Temporal } from '@js-temporal/polyfill'

import { timestampSchema, type EventType } from './event-primitives'
import type { TimelineEvent } from './event-schema'

type ResourceOf<Type extends EventType, Event = TimelineEvent> = Event extends {
  type: infer Types
  resource: infer Resource
}
  ? Type extends Types
    ? Resource
    : never
  : never

const resourceKeyFields: { [Type in EventType]?: keyof ResourceOf<Type> } = {
  pr_opened: 'number',
  pr_merged: 'number',
  issue_opened: 'number',
  review: 'id',
  review_comment: 'id',
  issue_comment: 'id',
  commit: 'sha',
}

export function resourceKey(event: TimelineEvent): string | undefined {
  const field = resourceKeyFields[event.type]
  if (field === undefined) return undefined
  const resource: Partial<Record<string, unknown>> = event.resource
  return String(resource[field]).toLowerCase()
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

// Two values disagree only when both are known.
export function disagree<T>(first: T | undefined, second: T | undefined): boolean {
  return first !== undefined && second !== undefined && first !== second
}

export function numericConflict(first: ActionIdentity, second: ActionIdentity): boolean {
  return disagree(first.repository.id, second.repository.id)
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
    !disagree(first.actorId, second.actorId) && !disagree(first.authorId, second.authorId)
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

function contradict(first: ActionIdentity, second: ActionIdentity): boolean {
  return (
    first.type !== second.type ||
    numericConflict(first, second) ||
    disagree(first.resourceKey, second.resourceKey)
  )
}

function sameKnownResource(first: ActionIdentity, second: ActionIdentity): boolean {
  if (first.resourceKey === undefined || first.resourceKey !== second.resourceKey) {
    return false
  }
  if (first.repository.id !== undefined && first.repository.id === second.repository.id) {
    return true
  }
  return corroboratedByName(first, second)
}

export function sameAction(first: ActionIdentity, second: ActionIdentity): boolean {
  if (contradict(first, second)) return false
  return sameOfficial(first, second) || sameKnownResource(first, second)
}

export function withRepositoryId(
  event: TimelineEvent,
  id: number | undefined,
): TimelineEvent {
  if (id === undefined) return event
  const resolved = { ...event, repository: { ...event.repository, id } }
  return { ...resolved, id: logicalId(resolved) }
}
