import { z } from 'zod'

import { digestSchema, monthFilename } from './dataset-storage'
import {
  compareText,
  monthSchema,
  repositorySchema,
  timestampSchema,
  type TimelineEvent,
} from './events'

export const publicVersion = 2

export class UnsupportedVersionError extends Error {
  constructor() {
    super('Unsupported public data version')
  }
}

export const detailKinds = [
  'pr',
  'issue',
  'issue_comment',
  'review_comment',
  'review',
  'commit',
  'release',
] as const
export type DetailKind = (typeof detailKinds)[number]

export function detailKindOf(type: TimelineEvent['type']): DetailKind {
  if (type.startsWith('pr_')) return 'pr'
  if (type.startsWith('issue_') && type !== 'issue_comment') return 'issue'
  return type as DetailKind
}

export const detailTextLimit = 20000

export function detailFilename(month: string): string {
  return 'details/' + monthFilename(month)
}

export const repositoriesFilename = 'repositories.json'

const positiveId = z.number().int().positive().safe()

export const detailSchema = z.strictObject({
  id: z.string().min(1).max(250),
  kind: z.enum(detailKinds),
  text: z
    .string()
    .min(1)
    .max(detailTextLimit * 2)
    .refine(
      (text) => Array.from(text).length <= detailTextLimit,
      'Detail text exceeds the limit',
    ),
  truncated: z.literal(true).optional(),
  capturedAt: timestampSchema,
  path: z.string().min(1).max(1000).optional(),
  line: positiveId.optional(),
})
export type Detail = z.infer<typeof detailSchema>

export const detailFileSchema = z
  .strictObject({
    version: z.literal(publicVersion),
    month: monthSchema,
    details: z.array(detailSchema).min(1),
  })
  .refine(
    (file) =>
      file.details.every(
        (detail, index) =>
          index === 0 || compareText(file.details[index - 1].id, detail.id) < 0,
      ),
    'Unordered or duplicate details',
  )
export type DetailFile = z.infer<typeof detailFileSchema>

const repositoryName = repositorySchema.shape.name
const repositoryBase = {
  id: positiveId.optional(),
  names: z.array(repositoryName).min(1),
}

export const repositoryEntrySchema = z.union([
  z
    .strictObject({
      ...repositoryBase,
      fullName: repositoryName,
      description: z.string().max(5000).nullable(),
      language: z.string().min(1).max(200).nullable(),
      topics: z.array(z.string().min(1).max(200)).max(100),
      stars: z.number().int().nonnegative().safe(),
      collectedAt: timestampSchema,
      url: z.url(),
    })
    .refine(
      (entry) => entry.url === 'https://github.com/' + entry.fullName,
      'Invalid repository link',
    ),
  z.strictObject({ ...repositoryBase, unavailable: z.literal(true) }),
])
export type RepositoryEntry = z.infer<typeof repositoryEntrySchema>

export const repositoryFileSchema = z.strictObject({
  version: z.literal(publicVersion),
  repositories: z.array(repositoryEntrySchema),
})
export type RepositoryFile = z.infer<typeof repositoryFileSchema>

export const fileReference = z.strictObject({
  filename: z.string(),
  digest: digestSchema,
})
