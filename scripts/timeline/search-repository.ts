import { repositorySchema, type TimelineEvent } from '../../src/timeline/events'

import { type JsonObject, number, object, text } from './adapters/github-rest'
import type { Evidence } from './evidence'
import type { NormalizeContext, SearchAction } from './normalize-primitives'
import { WithheldResource } from './visibility'

type Repository = TimelineEvent['repository']

function repositoryFromApiUrl(value: unknown): string {
  const url = new URL(text(value))
  if (
    url.origin !== 'https://api.github.com' ||
    !/^\/repos\/[\w.-]+\/[\w.-]+$/.test(url.pathname) ||
    url.search ||
    url.hash
  ) {
    throw new WithheldResource()
  }
  return url.pathname.slice('/repos/'.length)
}

export function hitRepository(hit: JsonObject, action: SearchAction): Repository {
  if (action !== 'commit') {
    return repositorySchema.parse({ name: repositoryFromApiUrl(hit.repository_url) })
  }
  const repository = object(hit.repository)
  return repositorySchema.parse({
    name: text(repository.full_name),
    ...(repository.id ? { id: number(repository.id) } : {}),
  })
}

async function officialRepository(evidence: Evidence, name: string): Promise<Repository> {
  const data = await evidence.detail('/repos/' + name)
  const official = repositorySchema.parse({ name: data.full_name, id: data.id })
  if (
    data.private !== false ||
    (data.visibility && data.visibility !== 'public') ||
    data.html_url !== 'https://github.com/' + official.name
  ) {
    throw new WithheldResource()
  }
  return official
}

// Search already filters by is:public, so a failed lookup costs only the official identity.
export async function identifyRepository(
  context: NormalizeContext,
  searched: Repository,
): Promise<Repository> {
  if (searched.id || context.known.repository(searched.name)) return searched
  return officialRepository(context.evidence, searched.name).catch(() => searched)
}
