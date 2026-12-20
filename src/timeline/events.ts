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
const sensitiveText = /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{12,}/
const identifier = z.string().min(1).max(250).refine(value => !sensitiveText.test(value), 'Sensitive content is not publishable')
const positiveId = z.number().int().positive().safe()
const sha = z.string().regex(/^[a-f0-9]{40,64}$/i)
export const publicIdentity = z.strictObject({
  id: positiveId,
  login: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,99}$/),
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
  subject: z.string().min(1).max(1000).refine(value => !sensitiveText.test(value), 'Sensitive content is not publishable'),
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

export function logicalId(event: TimelineEvent): string {
  const repo = event.repository.id ?? event.repository.name.toLowerCase()
  switch (event.type) {
    case 'pr_opened':
    case 'pr_merged':
    case 'issue_opened':
      return `repo:${repo}:${event.type}:${event.resource.number}`
    case 'review':
    case 'review_comment':
    case 'issue_comment':
      return `repo:${repo}:${event.type}:${event.resource.id}`
    case 'commit':
      return `repo:${repo}:commit:${event.resource.sha.toLowerCase()}`
    default:
      return event.id
  }
}
