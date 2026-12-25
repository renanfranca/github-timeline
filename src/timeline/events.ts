import { z } from 'zod'
import { Temporal } from '@js-temporal/polyfill'
import { localDate } from './calendar'

export const subjectId = 6011616
export const subjectLogin = 'renanfranca'
export const eventTypes = [
  'pr_opened', 'pr_merged', 'pr_closed', 'pr_reopened', 'review', 'review_comment',
  'issue_opened', 'issue_closed', 'issue_reopened', 'issue_comment', 'commit', 'push',
  'release', 'ref_created', 'ref_deleted', 'fork', 'star',
] as const
export const eventTypeSchema = z.enum(eventTypes)
export type EventType = z.infer<typeof eventTypeSchema>
export const sourceSchema = z.enum(['rest-events', 'rest-search', 'gharchive'])
export type Source = z.infer<typeof sourceSchema>
const identifier = z.string().min(1).max(250)
const positiveId = z.number().int().positive().safe()
const sha = z.string().regex(/^[a-f0-9]{40,64}$/i)
export const publicIdentity = z.strictObject({
  id: positiveId,
  login: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,99}(\[bot\])?$/),
})
export const repositorySchema = z.strictObject({
  id: positiveId.optional(),
  name: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).max(250),
})
export const timestampSchema = z.iso.datetime().refine(timestamp => {
  try { Temporal.Instant.from(timestamp); return true } catch { return false }
}, 'Invalid UTC timestamp')
export const daySchema = z.iso.date()
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
const base = {
  id: identifier,
  timestamp: timestampSchema,
  localDate: daySchema,
  actor: publicIdentity,
  author: publicIdentity.optional(),
  relationship: z.enum(['actor', 'author', 'accepted_pr']),
  repository: repositorySchema,
  sourceRefs: z.array(z.strictObject({ source: sourceSchema, id: identifier })).min(1),
  url: z.url().max(2048),
  subject: z.string().min(1).max(1000),
}
const numbered = z.strictObject({ number: positiveId })
const comment = z.strictObject({ number: positiveId, id: positiveId })
const ref = z.strictObject({ kind: z.enum(['repository', 'branch', 'tag']), ref: identifier.optional() })
export const eventSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...base, type: z.enum(['pr_opened', 'pr_merged', 'pr_closed', 'pr_reopened', 'issue_opened', 'issue_closed', 'issue_reopened']), resource: numbered }),
  z.strictObject({ ...base, type: z.literal('review'), resource: comment.extend({ outcome: identifier.optional() }) }),
  z.strictObject({ ...base, type: z.enum(['review_comment', 'issue_comment']), resource: comment }),
  z.strictObject({ ...base, type: z.literal('commit'), resource: z.strictObject({ sha }) }),
  z.strictObject({ ...base, type: z.literal('push'), resource: z.strictObject({ ref: identifier, before: sha.optional(), head: sha.optional() }) }),
  z.strictObject({ ...base, type: z.literal('release'), resource: z.strictObject({ id: positiveId, tag: identifier.optional() }) }),
  z.strictObject({ ...base, type: z.enum(['ref_created', 'ref_deleted']), resource: ref }),
  z.strictObject({ ...base, type: z.literal('fork'), resource: z.strictObject({ fork: repositorySchema }) }),
  z.strictObject({ ...base, type: z.literal('star'), resource: z.strictObject({}) }),
]).superRefine((event, ctx) => {
  const url = new URL(event.url)
  const path = url.pathname.toLowerCase()
  const repoPath = '/' + event.repository.name.toLowerCase()
  const forkPath = event.type === 'fork' ? '/' + event.resource.fork.name.toLowerCase() : repoPath
  const validRepo = [repoPath, forkPath].some(prefix => path === prefix || path.startsWith(prefix + '/'))
  const validRelationship = event.relationship === 'actor'
    ? event.actor.id === subjectId
    : event.relationship === 'author'
      ? event.type === 'commit' && event.author?.id === subjectId
      : event.type === 'pr_merged' && event.actor.id !== subjectId && event.author?.id === subjectId
  if (event.localDate !== localDate(event.timestamp) || url.protocol !== 'https:' || url.hostname !== 'github.com' ||
      url.username || url.password || url.port || url.search || !validRepo || !validRelationship) {
    ctx.addIssue({ code: 'custom', message: 'Invalid event date, public link, or identity' })
  }
})
export type TimelineEvent = z.infer<typeof eventSchema>

export const compareText = (first: string, second: string) => first < second ? -1 : first > second ? 1 : 0
export function compareEvents(first: TimelineEvent, second: TimelineEvent): number {
  return Temporal.Instant.compare(second.timestamp, first.timestamp) || compareText(first.id, second.id)
}

export function resourceKey(event: TimelineEvent): string | undefined {
  switch (event.type) {
    case 'pr_opened':
    case 'pr_merged':
    case 'issue_opened': return String(event.resource.number)
    case 'review':
    case 'review_comment':
    case 'issue_comment': return String(event.resource.id)
    case 'commit': return event.resource.sha.toLowerCase()
    default: return undefined
  }
}

export function logicalId(event: TimelineEvent): string {
  const key = resourceKey(event)
  return key === undefined ? event.id : `repo:${event.repository.id ?? event.repository.name.toLowerCase()}:${event.type}:${key}`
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
    repository: event.repository, type: event.type, resourceKey: resourceKey(event),
    sourceRefs: event.sourceRefs, actorId: event.actor.id, authorId: event.author?.id ?? (event.type === 'pr_merged' ? undefined : event.actor.id),
    timestamp: event.timestamp,
  }
}

export function officialIds(identity: ActionIdentity): string[] {
  return identity.sourceRefs.filter(ref => ref.source !== 'rest-search' && /^\d+$/.test(ref.id)).map(ref => ref.id)
}

export function sameOfficial(first: ActionIdentity, second: ActionIdentity): boolean {
  return officialIds(first).some(id => officialIds(second).includes(id))
}

export function numericConflict(first: ActionIdentity, second: ActionIdentity): boolean {
  return first.repository.id !== undefined && second.repository.id !== undefined && first.repository.id !== second.repository.id
}

export function sameNamedResource(first: ActionIdentity, second: ActionIdentity): boolean {
  return first.type === second.type && first.resourceKey !== undefined && first.resourceKey === second.resourceKey &&
    first.repository.name.toLowerCase() === second.repository.name.toLowerCase() && !numericConflict(first, second)
}

export function participantsAgree(first: ActionIdentity, second: ActionIdentity): boolean {
  return (first.actorId === undefined || second.actorId === undefined || first.actorId === second.actorId) &&
    (first.authorId === undefined || second.authorId === undefined || first.authorId === second.authorId)
}

function conflictingResource(first: ActionIdentity, second: ActionIdentity): boolean {
  return first.resourceKey !== undefined && second.resourceKey !== undefined && first.resourceKey !== second.resourceKey
}

function sameInstant(first: ActionIdentity, second: ActionIdentity): boolean {
  return first.timestamp !== undefined && second.timestamp !== undefined &&
    Number.isFinite(Date.parse(first.timestamp)) && Number.isFinite(Date.parse(second.timestamp)) &&
    Temporal.Instant.compare(first.timestamp, second.timestamp) === 0
}

function bothNameAParticipant(first: ActionIdentity, second: ActionIdentity): boolean {
  return first.actorId !== undefined && second.actorId !== undefined || first.authorId !== undefined && second.authorId !== undefined
}

function corroboratedByName(first: ActionIdentity, second: ActionIdentity): boolean {
  return sameNamedResource(first, second) && participantsAgree(first, second) && sameInstant(first, second) && bothNameAParticipant(first, second)
}

export function sameAction(first: ActionIdentity, second: ActionIdentity): boolean {
  if (first.type !== second.type || numericConflict(first, second) || conflictingResource(first, second)) return false
  if (sameOfficial(first, second)) return true
  if (first.resourceKey === undefined || first.resourceKey !== second.resourceKey) return false
  if (first.repository.id !== undefined && first.repository.id === second.repository.id) return true
  return corroboratedByName(first, second)
}

export function withRepositoryId(event: TimelineEvent, id: number | undefined): TimelineEvent {
  if (id === undefined || id === event.repository.id) return event
  const resolved = { ...event, repository: { ...event.repository, id } }
  return { ...resolved, id: logicalId(resolved) }
}
