import { repositorySchema, type EventType, type TimelineEvent } from '../../src/timeline/events'
import { type GitHubRest, type JsonObject, number, object, text } from './adapters/github-rest'
import { parseSourceJson } from './adapters/source-store'
import { Evidence } from './evidence'
import { KnownEvents } from './known-events'
import { normalizePush } from './normalize-commits'
import { dispatchEvent } from './normalize-event-handlers'
import {
  authored, eventId, identity, normalized, safeSubject, sourceTimestamp,
  type EventBase, type EventSource, type NormalizeContext, type NormalizedEvent,
} from './normalize-primitives'
import { normalizeSearch, type NormalizeSearchOptions } from './normalize-search'
import { explicitlyPrivate, WithheldResource } from './visibility'

export { authored, identity, normalized, normalizeSearch, safeSubject, sourceTimestamp }
export type { NormalizedEvent, NormalizeSearchOptions }
export type NormalizeEventOptions = { known?: KnownEvents; comparePush?: boolean; evidence?: Evidence }

type Classification = { type?: EventType; key?: string }
type EventMeta = { source: EventSource; id: string; timestamp: string; actorId: number; repository: TimelineEvent['repository'] }

const simpleEventTypes: Record<string, EventType> = {
  PushEvent: 'push', ReleaseEvent: 'release', CreateEvent: 'ref_created', DeleteEvent: 'ref_deleted', ForkEvent: 'fork',
}
const resourceIdTypes = new Set<EventType>(['review', 'review_comment', 'issue_comment', 'release'])

async function resolveEventActor(client: GitHubRest, rawActor: JsonObject, source: EventSource) {
  if (source === 'gharchive' && rawActor.id == null && typeof rawActor.login === 'string' && rawActor.login.toLowerCase() === 'renanfranca') {
    const resolved = await client.detail('/users/renanfranca')
    if (resolved.created_at !== '2013-11-22T16:03:44Z') throw new WithheldResource()
    return authored(resolved)
  }
  return authored(rawActor)
}

function classifyPullRequest(payload: JsonObject): Classification {
  if (payload.action === 'opened') return { type: 'pr_opened', key: String(number(payload.number ?? object(payload.pull_request).number)) }
  if (payload.action === 'reopened') return { type: 'pr_reopened' }
  if (payload.action !== 'closed') return {}
  const merged = object(payload.pull_request).merged
  if (merged === true) return { type: 'pr_merged', key: String(number(payload.number ?? object(payload.pull_request).number)) }
  if (merged === false) return { type: 'pr_closed' }
  return {}
}

function classifyEvent(rawType: unknown, payload: JsonObject): Classification {
  if (rawType === 'PullRequestEvent') return classifyPullRequest(payload)
  if (rawType === 'IssuesEvent') {
    if (payload.action === 'opened') return { type: 'issue_opened', key: String(number(object(payload.issue).number)) }
    if (payload.action === 'closed') return { type: 'issue_closed' }
    if (payload.action === 'reopened') return { type: 'issue_reopened' }
    return {}
  }
  if (rawType === 'PullRequestReviewEvent' && payload.action === 'submitted') return { type: 'review', key: String(number(object(payload.review).id)) }
  if (rawType === 'PullRequestReviewCommentEvent' && payload.action === 'created') return { type: 'review_comment', key: String(number(object(payload.comment).id)) }
  if (rawType === 'IssueCommentEvent' && payload.action === 'created') return { type: 'issue_comment', key: String(number(object(payload.comment).id)) }
  if (rawType === 'WatchEvent' && payload.action === 'started') return { type: 'star' }
  return typeof rawType === 'string' && rawType in simpleEventTypes ? { type: simpleEventTypes[rawType] } : {}
}

function candidateResource(type: EventType, payload: JsonObject, parent: JsonObject): JsonObject {
  if (type === 'review') return object(payload.review ?? {})
  if (type === 'review_comment' || type === 'issue_comment') return object(payload.comment ?? {})
  if (type === 'release') return object(payload.release ?? {})
  return parent
}

function candidateActionTime(type: EventType, key: string | undefined, resource: JsonObject): unknown {
  if (type === 'pr_merged') return resource.merged_at
  if (type === 'review') return resource.submitted_at
  return key === undefined ? undefined : resource.created_at
}

function buildEventCandidate(classification: Classification, payload: JsonObject, meta: EventMeta) {
  const { type, key } = classification
  if (!type) return undefined
  const parent = object(payload.pull_request ?? payload.issue ?? {})
  const resource = candidateResource(type, payload, parent)
  const parentNumber = payload.number ?? parent.number
  const actionTime = candidateActionTime(type, key, resource)
  return {
    repository: meta.repository, type, resourceKey: key, ref: { source: meta.source, id: meta.id }, actorId: meta.actorId,
    authorId: resource.user ? identity(resource.user).id : undefined,
    timestamp: typeof actionTime === 'string' ? sourceTimestamp(actionTime) : meta.timestamp,
    resource: {
      number: parentNumber === undefined ? undefined : number(parentNumber),
      id: resource.id !== undefined && resourceIdTypes.has(type) ? number(resource.id) : undefined,
      ref: typeof payload.ref === 'string' ? payload.ref : undefined,
      kind: typeof payload.ref_type === 'string' ? payload.ref_type : undefined,
      before: typeof payload.before === 'string' ? payload.before : undefined,
      head: typeof payload.head === 'string' ? payload.head : undefined,
    },
  }
}

function resolveKnownEvent(known: KnownEvents, candidate: ReturnType<typeof buildEventCandidate>, repoIdentity: TimelineEvent['repository']) {
  const excluded = candidate ? known.excluded(candidate) : false
  let accepted = !excluded && candidate ? known.find(candidate) : undefined
  const repository = accepted?.repository ?? repoIdentity
  const suppressed = excluded || (candidate ? known.excluded({ ...candidate, repository }) : false)
  if (!accepted && !suppressed && candidate) accepted = known.find({ ...candidate, repository })
  return { accepted, suppressed, repository }
}

export async function normalizeEvent(
  client: GitHubRest, value: unknown, source: EventSource, options: NormalizeEventOptions = {},
): Promise<NormalizedEvent> {
  const raw = object(value)
  if (explicitlyPrivate(raw)) throw new WithheldResource()
  const context: NormalizeContext = { client, known: options.known ?? new KnownEvents(), evidence: options.evidence ?? new Evidence(client) }
  const actor = await resolveEventActor(client, object(raw.actor), source)
  const repo = object(raw.repo)
  const repoIdentity = repositorySchema.parse({ name: text(repo.name), ...(repo.id ? { id: number(repo.id) } : {}) })
  const timestamp = sourceTimestamp(raw.created_at)
  const id = eventId(raw.id)
  const payload = object(typeof raw.payload === 'string' ? parseSourceJson(raw.payload) : raw.payload)
  const classification = classifyEvent(raw.type, payload)
  const candidate = buildEventCandidate(classification, payload, { source, id, timestamp, actorId: actor.id, repository: repoIdentity })
  const state = resolveKnownEvent(context.known, candidate, repoIdentity)
  if (classification.type !== 'push') {
    if (state.suppressed) return { events: [], gaps: [] }
    if (state.accepted) return { events: [state.accepted], gaps: [] }
  }
  const base: EventBase = {
    id: 'event:' + id, timestamp, actor, relationship: 'actor',
    repository: state.repository, sourceRefs: [{ source, id }], url: 'https://github.com/' + state.repository.name,
  }
  if (raw.type === 'PushEvent') {
    return normalizePush(context, base, payload, {
      id, source, comparePush: options.comparePush ?? false, accepted: state.accepted, suppressed: state.suppressed,
    })
  }
  return dispatchEvent(context, base, String(raw.type), payload)
}
