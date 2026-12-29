import { repositorySchema, type TimelineEvent } from '../../src/timeline/events'

import {
  type GitHubRest,
  type JsonObject,
  number,
  object,
  text,
} from './adapters/github-rest'
import { parseSourceJson } from './adapters/source-store'
import { eventCandidate } from './event-candidate'
import type { Candidate, KnownEvents } from './known-events'
import { contextOf, type ContextOptions } from './normalize-context'
import { dispatchEvent } from './normalize-event-handlers'
import {
  authored,
  eventId,
  identity,
  normalized,
  safeSubject,
  sourceTimestamp,
  type EventBase,
  type EventSource,
  type NormalizedEvent,
} from './normalize-primitives'
import { normalizePush } from './normalize-push'
import { normalizeSearch, type NormalizeSearchOptions } from './normalize-search'
import { subjectSince } from './subject-account'
import { explicitlyPrivate, WithheldResource } from './visibility'

export { authored, identity, normalized, normalizeSearch, safeSubject, sourceTimestamp }
export type { NormalizedEvent, NormalizeSearchOptions }
export type NormalizeEventOptions = ContextOptions & { comparePush?: boolean }

type Repository = TimelineEvent['repository']
type FeedRecord = Pick<EventBase, 'id' | 'timestamp' | 'actor' | 'repository'> & {
  type: unknown
  source: EventSource
  payload: JsonObject
}
type Resolution = {
  repository: Repository
  suppressed: boolean
  accepted?: TimelineEvent
}

// The first archives name the account without its number.
function isUnnumberedSubject({ id, login }: JsonObject): boolean {
  const unnumbered = id === undefined || id === null
  return unnumbered && typeof login === 'string' && login.toLowerCase() === 'renanfranca'
}

async function eventActor(
  client: GitHubRest,
  { id, login }: JsonObject,
  source: EventSource,
): Promise<TimelineEvent['actor']> {
  if (source !== 'gharchive' || !isUnnumberedSubject({ id, login })) {
    return authored({ id, login })
  }
  const resolved = await client.detail('/users/renanfranca')
  if (resolved.created_at !== subjectSince) throw new WithheldResource()
  return authored(resolved)
}

function eventRepository(value: unknown): Repository {
  const raw = object(value)
  const numbered = raw.id ? { id: number(raw.id) } : {}
  return repositorySchema.parse({ name: text(raw.name), ...numbered })
}

async function feedRecord(
  client: GitHubRest,
  raw: JsonObject,
  source: EventSource,
): Promise<FeedRecord> {
  const actor = await eventActor(client, object(raw.actor), source)
  const repository = eventRepository(raw.repo)
  const timestamp = sourceTimestamp(raw.created_at)
  const id = eventId(raw.id)
  const { type, payload: value } = raw
  const payload = object(typeof value === 'string' ? parseSourceJson(value) : value)
  return { type, source, id, timestamp, actor, repository, payload }
}

function resolveKnown(
  known: KnownEvents,
  candidate: Candidate | undefined,
  repository: Repository,
): Resolution {
  if (!candidate) return { repository, suppressed: false }
  if (known.excluded(candidate)) return { repository, suppressed: true }
  const accepted = known.find(candidate)
  if (!accepted) return { repository, suppressed: false }
  const published = { ...candidate, repository: accepted.repository }
  const suppressed = known.excluded(published)
  return { repository: accepted.repository, suppressed, accepted }
}

function eventBase(record: FeedRecord, repository: Repository): EventBase {
  const { id, source, timestamp, actor } = record
  const url = 'https://github.com/' + repository.name
  const sourceRefs = [{ source, id }]
  const action = { timestamp, actor, relationship: 'actor' as const }
  return { id: 'event:' + id, ...action, repository, sourceRefs, url }
}

// Gives nothing for an action that no stored evidence describes.
function knownOutcome({ suppressed, accepted }: Resolution): NormalizedEvent | undefined {
  if (suppressed) return { events: [], gaps: [] }
  return accepted && { events: [accepted], gaps: [] }
}

export async function normalizeEvent(
  client: GitHubRest,
  value: unknown,
  source: EventSource,
  options: NormalizeEventOptions = {},
): Promise<NormalizedEvent> {
  const raw = object(value)
  if (explicitlyPrivate(raw)) throw new WithheldResource()
  const context = contextOf(client, options)
  const record = await feedRecord(client, raw, source)
  const { type, payload, id } = record
  const candidate = eventCandidate(type, payload, { ...record, actorId: record.actor.id })
  const known = resolveKnown(context.known, candidate, record.repository)
  const base = eventBase(record, known.repository)
  if (type === 'PushEvent') {
    const { comparePush } = options
    return normalizePush(context, base, payload, { id, source, comparePush, ...known })
  }
  return knownOutcome(known) ?? dispatchEvent(context, base, type, payload)
}
