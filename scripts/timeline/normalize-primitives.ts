import { Temporal } from '@js-temporal/polyfill'
import { localDate } from '../../src/timeline/calendar'
import { eventSchema, logicalId, publicIdentity, subjectId, type Source, type TimelineEvent } from '../../src/timeline/events'
import { type GitHubRest, number, object, text } from './adapters/github-rest'
import type { Evidence } from './evidence'
import type { KnownEvents } from './known-events'
import { verifiedLink, WithheldResource } from './visibility'

export type EventSource = Exclude<Source, 'rest-search'>
export type SearchAction = 'pr_opened' | 'pr_merged' | 'issue_opened' | 'commit'
export type NormalizedEvent = { events: TimelineEvent[]; gaps: string[] }
export type NormalizeContext = { client: GitHubRest; known: KnownEvents; evidence: Evidence }
export type EventBase = {
  id: string
  timestamp: string
  actor: ReturnType<typeof identity>
  relationship: 'actor'
  repository: TimelineEvent['repository']
  sourceRefs: { source: EventSource; id: string }[]
  url: string
}

export function identity(value: unknown) {
  const raw = object(value)
  return publicIdentity.parse({ id: number(raw.id), login: raw.login })
}

export function authored(value: unknown) {
  const author = identity(value)
  if (author.id !== subjectId) throw new WithheldResource()
  return author
}

export function safeSubject(value: unknown, fallback?: string): string {
  if (fallback && (typeof value !== 'string' || !value.trim() || value.length > 1000000)) return fallback
  if (typeof value !== 'string' || value.length > 1000000) throw new WithheldResource()
  const subject = value.trim().slice(0, 1000)
  if (!subject && fallback) return fallback
  if (!subject) throw new WithheldResource()
  return subject
}

export function normalized(raw: Omit<TimelineEvent, 'id' | 'localDate'> & { id: string }): TimelineEvent {
  const event = eventSchema.parse({ ...raw, localDate: localDate(raw.timestamp) })
  return { ...event, id: logicalId(event) }
}

export function sourceLink(value: unknown, repository: TimelineEvent['repository']): string {
  try { return verifiedLink(value, repository) } catch { return 'https://github.com/' + repository.name }
}

export function eventId(value: unknown): string {
  const id = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : text(value)
  if (!/^\d+$/.test(id)) throw new WithheldResource()
  return id
}

export function sourceTimestamp(value: unknown): string {
  const timestamp = text(value).replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?) UTC$/, '$1T$2Z')
  return timestamp.endsWith('Z') ? timestamp : Temporal.Instant.from(timestamp).toString()
}
