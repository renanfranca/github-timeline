import { createHash } from 'node:crypto'
import { detailTextLimit } from '../../src/timeline/dataset'
import { repositorySchema, type TimelineEvent } from '../../src/timeline/events'
import { isSourceObject, parseSourceJson } from './adapters/source-store'

export type JsonObject = Record<string, unknown>
export type Found = { text: string | null; authorId?: number; path?: string; line?: number }
export type ContextState = {
  pending: string[]
  unavailable: Record<string, string>
  repositories: Record<string, string>
}

export const detailTypes = new Set<TimelineEvent['type']>([
  'pr_opened', 'pr_merged', 'pr_closed', 'pr_reopened', 'issue_opened', 'issue_closed', 'issue_reopened',
  'issue_comment', 'review_comment', 'review', 'commit', 'release',
])

export function resourcePath(event: TimelineEvent): string | undefined {
  switch (event.type) {
    case 'pr_opened': case 'pr_merged': case 'pr_closed': case 'pr_reopened':
      return '/pulls/' + event.resource.number
    case 'issue_opened': case 'issue_closed': case 'issue_reopened':
      return '/issues/' + event.resource.number
    case 'commit': return '/commits/' + event.resource.sha
    case 'review': return '/pulls/' + event.resource.number + '/reviews/' + event.resource.id
    case 'review_comment': return '/pulls/comments/' + event.resource.id
    case 'issue_comment': return '/issues/comments/' + event.resource.id
    case 'release': return '/releases/' + event.resource.id
    default: return undefined
  }
}

export function resourceGroup(event: TimelineEvent): string | undefined {
  const path = resourcePath(event)
  return path && (event.repository.id ?? event.repository.name.toLowerCase()) + path.toLowerCase()
}

export function repositoryKey(repository: TimelineEvent['repository']): string {
  return String(repository.id ?? repository.name.toLowerCase())
}

export const repositoryHash = (repository: TimelineEvent['repository']) =>
  createHash('sha256').update('repository:' + repositoryKey(repository)).digest('hex')

export function publicRepositoryRecord(record: JsonObject): boolean {
  if (typeof record.id !== 'number' || !Number.isSafeInteger(record.id) || record.id <= 0) return false
  if (!repositorySchema.shape.name.safeParse(record.full_name).success) return false
  return record.private === false && (record.visibility === undefined || record.visibility === 'public') &&
    record.html_url === 'https://github.com/' + record.full_name
}

export function truncate(text: string): { text: string; truncated?: true } {
  const points = Array.from(text)
  return points.length > detailTextLimit ? { text: points.slice(0, detailTextLimit).join(''), truncated: true } : { text }
}

function payloadOf(record: JsonObject): JsonObject | undefined {
  if (isSourceObject(record.payload)) return record.payload
  if (typeof record.payload !== 'string') return undefined
  try {
    const parsed = parseSourceJson(record.payload)
    return isSourceObject(parsed) ? parsed : undefined
  } catch { return undefined }
}

function candidates(record: JsonObject): JsonObject[] {
  const payload = payloadOf(record)
  const values: unknown[] = [record]
  if (payload) {
    values.push(payload.pull_request, payload.issue, payload.comment, payload.review, payload.release)
    if (Array.isArray(payload.commits)) values.push(...payload.commits)
  }
  if (Array.isArray(record.commits)) values.push(...record.commits)
  return values.filter(isSourceObject)
}

function matchCommitRecord(sha: string, candidate: JsonObject): Found | undefined {
  if (typeof candidate.sha !== 'string' || candidate.sha.toLowerCase() !== sha.toLowerCase()) return undefined
  const commit = isSourceObject(candidate.commit) ? candidate.commit : candidate
  return typeof commit.message === 'string' ? { text: commit.message } : undefined
}

function matchesResourceIdentity(resource: TimelineEvent['resource'], candidate: JsonObject): boolean {
  if ('id' in resource) return String(candidate.id) === String(resource.id)
  if ('number' in resource) return String(candidate.number) === String(resource.number)
  return false
}

function reviewCommentMeta(candidate: JsonObject): Pick<Found, 'path' | 'line'> {
  const line = [candidate.line, candidate.original_line]
    .find(value => typeof value === 'number' && Number.isSafeInteger(value) && value > 0) as number | undefined
  const path = typeof candidate.path === 'string' && candidate.path.trim() ? candidate.path.slice(0, 1000) : undefined
  return { ...(path ? { path } : {}), ...(line ? { line } : {}) }
}

function matchBodyRecord(event: TimelineEvent, candidate: JsonObject): Found | undefined {
  if (!('body' in candidate) || (candidate.body !== null && typeof candidate.body !== 'string')) return undefined
  const authorField = event.type === 'release' ? candidate.author : candidate.user
  if (!isSourceObject(authorField)) return undefined
  if (!matchesResourceIdentity(event.resource, candidate)) return undefined
  const authorId = typeof authorField.id === 'number' ? authorField.id : undefined
  const meta = event.type === 'review_comment' ? reviewCommentMeta(candidate) : {}
  return { text: candidate.body as string | null, authorId, ...meta }
}

// Returns the event's resource record held by a source record, when the record
// carries the displayed text field.
export function resourceRecord(event: TimelineEvent, record: JsonObject): Found | undefined {
  const resource = event.resource
  for (const candidate of candidates(record)) {
    const found = 'sha' in resource
      ? matchCommitRecord(resource.sha, candidate)
      : matchBodyRecord(event, candidate)
    if (found) return found
  }
  return undefined
}
