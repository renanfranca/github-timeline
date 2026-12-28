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
import { Evidence } from './evidence'
import { KnownEvents, type Candidate } from './known-events'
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
  type NormalizeContext,
  type NormalizedEvent,
} from './normalize-primitives'
import { normalizePush } from './normalize-push'
import { normalizeSearch, type NormalizeSearchOptions } from './normalize-search'
import { subjectSince } from './subject-account'
import { explicitlyPrivate, WithheldResource } from './visibility'

export { authored, identity, normalized, normalizeSearch, safeSubject, sourceTimestamp }
export type { NormalizedEvent, NormalizeSearchOptions }
export type NormalizeEventOptions = {
  known?: KnownEvents
  comparePush?: boolean
  evidence?: Evidence
}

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

async function eventActor(
  client: GitHubRest,
  { id, login }: JsonObject,
  source: EventSource,
): Promise<TimelineEvent['actor']> {
  const named = typeof login === 'string' && login.toLowerCase() === 'renanfranca'
  const unnumbered = id === undefined || id === null
  if (source !== 'gharchive' || !unnumbered || !named) return authored({ id, login })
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

export async function normalizeEvent(
  client: GitHubRest,
  value: unknown,
  source: EventSource,
  options: NormalizeEventOptions = {},
): Promise<NormalizedEvent> {
  const raw = object(value)
  if (explicitlyPrivate(raw)) throw new WithheldResource()
  const { known = new KnownEvents(), evidence = new Evidence(client) } = options
  const context: NormalizeContext = { client, known, evidence }
  const record = await feedRecord(client, raw, source)
  const { type, payload, id } = record
  const candidate = eventCandidate(type, payload, { ...record, actorId: record.actor.id })
  const { repository, ...state } = resolveKnown(known, candidate, record.repository)
  const base = eventBase(record, repository)
  if (type === 'PushEvent') {
    const { comparePush = false } = options
    return normalizePush(context, base, payload, { id, source, comparePush, ...state })
  }
  if (state.suppressed) return { events: [], gaps: [] }
  if (state.accepted) return { events: [state.accepted], gaps: [] }
  return dispatchEvent(context, base, type, payload)
}
