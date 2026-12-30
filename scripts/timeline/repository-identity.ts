import { createHash } from 'node:crypto'

import { z } from 'zod'

import { repositorySchema, type TimelineEvent } from '../../src/timeline/events'

import type { JsonObject } from './adapters/json-values'
import { explicitlyPrivate } from './visibility'

export type Repository = TimelineEvent['repository']

// GitHub ignores the letter case of names and hashes.
export function caseless(text: string): string {
  return text.toLowerCase()
}

export function repositoryKey({ id, name }: Repository): string {
  return id === undefined ? caseless(name) : String(id)
}

export function repositoryHash(repository: Repository): string {
  const identity = 'repository:' + repositoryKey(repository)
  return createHash('sha256').update(identity).digest('hex')
}

const publicRepositorySchema = z
  .object({
    id: z.number().int().positive().safe(),
    full_name: repositorySchema.shape.name,
    private: z.literal(false),
    visibility: z.literal('public').optional(),
    html_url: z.string(),
  })
  .refine((record) => record.html_url === 'https://github.com/' + record.full_name)
export type PublicRepository = JsonObject & z.infer<typeof publicRepositorySchema>

export function isPublicRepository(record: JsonObject): record is PublicRepository {
  return publicRepositorySchema.safeParse(record).success
}

export function isConfirmedPublic(
  repository: Repository,
  record: JsonObject,
): record is PublicRepository {
  const sameNumber = [undefined, record.id].includes(repository.id)
  return sameNumber && isPublicRepository(record) && !explicitlyPrivate(record)
}
