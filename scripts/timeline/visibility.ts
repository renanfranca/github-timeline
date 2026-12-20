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

async function revalidateEvent(client: GitHubRest, event: TimelineEvent): Promise<void> {
  const repository = await publicRepository(client, event.repository)
  const prefix = '/repos/' + repository.name
  let path: string | undefined
  switch (event.type) {
    case 'pr_opened':
    case 'pr_merged':
    case 'pr_closed':
    case 'pr_reopened':
      path = '/pulls/' + event.resource.number
      break
    case 'issue_opened':
    case 'issue_closed':
    case 'issue_reopened':
      path = '/issues/' + event.resource.number
      break
    case 'review':
      path = '/pulls/' + event.resource.number + '/reviews/' + event.resource.id
      break
    case 'review_comment':
      path = '/pulls/comments/' + event.resource.id
      break
    case 'issue_comment':
      path = '/issues/comments/' + event.resource.id
      break
    case 'commit':
      path = '/commits/' + event.resource.sha
      break
    case 'release':
      path = '/releases/' + event.resource.id
      break
    case 'ref_created':
      if (event.resource.ref) path = '/git/ref/' + (event.resource.kind === 'branch' ? 'heads/' : 'tags/') +
        event.resource.ref.split('/').map(encodeURIComponent).join('/')
      break
    case 'fork':
      await publicRepository(client, event.resource.fork)
      break
  }
  if (path) {
    const detail = await client.detail(prefix + path)
    if (detail.draft === true) throw new WithheldResource()
    if (detail.html_url) verifiedLink(detail.html_url, repository)
  }
}

export async function revalidatePublished(client: GitHubRest, events: TimelineEvent[]): Promise<{ removeIds: string[]; deferredIds: string[] }> {
  const removeIds: string[] = []
  const deferredIds: string[] = []
  for (const event of events) {
    try { await revalidateEvent(client, event) }
    catch (error) {
      if (confirmedUnavailable(error)) removeIds.push(event.id)
      else deferredIds.push(event.id)
    }
  }
  return { removeIds, deferredIds }
}
