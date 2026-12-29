import { Temporal } from '@js-temporal/polyfill'
import { z } from 'zod'

import { localDate } from './calendar'
import {
  compareText,
  daySchema,
  identifier,
  positiveId,
  publicIdentity,
  repositorySchema,
  sha,
  sourceSchema,
  subjectId,
  timestampSchema,
} from './event-primitives'
import { isPublicLinkOf } from './github-link'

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
const ref = z.strictObject({
  kind: z.enum(['repository', 'branch', 'tag']),
  ref: identifier.optional(),
})

const eventUnionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...base,
    type: z.enum([
      'pr_opened',
      'pr_merged',
      'pr_closed',
      'pr_reopened',
      'issue_opened',
      'issue_closed',
      'issue_reopened',
    ]),
    resource: numbered,
  }),
  z.strictObject({
    ...base,
    type: z.literal('review'),
    resource: comment.extend({ outcome: identifier.optional() }),
  }),
  z.strictObject({
    ...base,
    type: z.enum(['review_comment', 'issue_comment']),
    resource: comment,
  }),
  z.strictObject({
    ...base,
    type: z.literal('commit'),
    resource: z.strictObject({ sha }),
  }),
  z.strictObject({
    ...base,
    type: z.literal('push'),
    resource: z.strictObject({
      ref: identifier,
      before: sha.optional(),
      head: sha.optional(),
    }),
  }),
  z.strictObject({
    ...base,
    type: z.literal('release'),
    resource: z.strictObject({ id: positiveId, tag: identifier.optional() }),
  }),
  z.strictObject({
    ...base,
    type: z.enum(['ref_created', 'ref_deleted']),
    resource: ref,
  }),
  z.strictObject({
    ...base,
    type: z.literal('fork'),
    resource: z.strictObject({ fork: repositorySchema }),
  }),
  z.strictObject({ ...base, type: z.literal('star'), resource: z.strictObject({}) }),
])

type RawTimelineEvent = z.infer<typeof eventUnionSchema>

function isValidEventUrl(event: RawTimelineEvent): boolean {
  const names = [event.repository.name]
  if (event.type === 'fork') names.push(event.resource.fork.name)
  return isPublicLinkOf(new URL(event.url), names)
}

function isAcceptedPr(event: RawTimelineEvent): boolean {
  return (
    event.type === 'pr_merged' &&
    event.actor.id !== subjectId &&
    event.author?.id === subjectId
  )
}

function isValidEventRelationship(event: RawTimelineEvent): boolean {
  if (event.relationship === 'actor') return event.actor.id === subjectId
  if (event.relationship === 'author') {
    return event.type === 'commit' && event.author?.id === subjectId
  }
  return isAcceptedPr(event)
}

export const eventSchema = eventUnionSchema.superRefine((event, ctx): void => {
  if (
    event.localDate !== localDate(event.timestamp) ||
    !isValidEventUrl(event) ||
    !isValidEventRelationship(event)
  ) {
    ctx.addIssue({
      code: 'custom',
      message: 'Invalid event date, public link, or identity',
    })
  }
})

export type TimelineEvent = z.infer<typeof eventSchema>

export function compareEvents(first: TimelineEvent, second: TimelineEvent): number {
  return (
    Temporal.Instant.compare(second.timestamp, first.timestamp) ||
    compareText(first.id, second.id)
  )
}
