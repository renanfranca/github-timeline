import type { TimelineEvent } from '../../src/timeline/events'

import { GitHubError, text } from './adapters/github-rest'
import { isSourceObject } from './adapters/source-store'

export function explicitlyPrivate(record: Record<string, unknown>): boolean {
  return [record, record.repo, record.repository].some(
    (value) =>
      isSourceObject(value) &&
      (value.public === false ||
        value.private === true ||
        value.visibility === 'private' ||
        value.visibility === 'internal'),
  )
}

export class WithheldResource extends Error {
  constructor() {
    super('Public resource unavailable or ineligible')
  }
}

export function confirmedUnavailable(error: unknown): boolean {
  return (
    error instanceof WithheldResource ||
    (error instanceof GitHubError && [404, 410, 451].includes(error.status))
  )
}

export function verifiedLink(
  value: unknown,
  repository: TimelineEvent['repository'],
): string {
  const link = new URL(text(value))
  const path = link.pathname.toLowerCase()
  const repositoryPath = '/' + repository.name.toLowerCase()
  const belongs = path === repositoryPath || path.startsWith(repositoryPath + '/')
  if (
    link.origin !== 'https://github.com' ||
    link.username ||
    link.password ||
    link.search ||
    !belongs
  ) {
    throw new WithheldResource()
  }
  return link.href
}
