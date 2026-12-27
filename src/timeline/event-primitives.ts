import { z } from 'zod'

export const subjectId = 6011616
export const subjectLogin = 'renanfranca'

export const eventTypes = [
  'pr_opened',
  'pr_merged',
  'pr_closed',
  'pr_reopened',
  'review',
  'review_comment',
  'issue_opened',
  'issue_closed',
  'issue_reopened',
  'issue_comment',
  'commit',
  'push',
  'release',
  'ref_created',
  'ref_deleted',
  'fork',
  'star',
] as const

export const eventTypeSchema = z.enum(eventTypes)
export type EventType = z.infer<typeof eventTypeSchema>

export const sourceSchema = z.enum(['rest-events', 'rest-search', 'gharchive'])
export type Source = z.infer<typeof sourceSchema>

export const identifier = z.string().min(1).max(250)
export const positiveId = z.number().int().positive().safe()
export const sha = z.string().regex(/^[a-f0-9]{40,64}$/i)

export const publicIdentity = z.strictObject({
  id: positiveId,
  login: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,99}(\[bot\])?$/),
})

export const repositorySchema = z.strictObject({
  id: positiveId.optional(),
  name: z
    .string()
    .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/)
    .max(250),
})

export const timestampSchema = z.iso.datetime()

export const daySchema = z.iso.date()
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)

export function compareText(first: string, second: string): number {
  return first < second ? -1 : first > second ? 1 : 0
}
