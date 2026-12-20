import { repositorySchema, type TimelineEvent } from '../../src/timeline/events'
import { GitHubError, GitHubRest, text } from './adapters/github-rest'

export class WithheldResource extends Error {
  constructor() { super('Public resource unavailable or ineligible') }
}
export function confirmedUnavailable(error: unknown): boolean {
  return error instanceof WithheldResource || error instanceof GitHubError && [404, 410, 451].includes(error.status)
}

export async function publicRepository(client: GitHubRest, candidate: { name: string; id?: number }) {
  const parsed = repositorySchema.parse(candidate)
  const data = await client.detail('/repos/' + parsed.name)
  const repo = repositorySchema.parse({ name: data.full_name, id: data.id })
  if (data.private !== false || data.visibility && data.visibility !== 'public' ||
      parsed.id !== undefined && parsed.id !== repo.id ||
      data.html_url !== 'https://github.com/' + repo.name) throw new WithheldResource()
  return repo
}

export function repositoryFromApiUrl(value: unknown): string {
  const url = new URL(text(value))
  if (url.origin !== 'https://api.github.com' || !/^\/repos\/[\w.-]+\/[\w.-]+$/.test(url.pathname) || url.search || url.hash) throw new WithheldResource()
  return url.pathname.slice('/repos/'.length)
}

export function verifiedLink(value: unknown, repository: TimelineEvent['repository']): string {
  const link = new URL(text(value))
  if (link.origin !== 'https://github.com' || link.username || link.password || link.search ||
      ![link.pathname.toLowerCase() === '/' + repository.name.toLowerCase(), link.pathname.toLowerCase().startsWith('/' + repository.name.toLowerCase() + '/')].some(Boolean)) throw new WithheldResource()
  return link.href
}
