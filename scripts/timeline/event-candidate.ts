import type { EventType, TimelineEvent } from '../../src/timeline/events'

import { number, object, type JsonObject } from './adapters/github-rest'
import type { Candidate } from './known-events'
import { identity, sourceTimestamp, type EventSource } from './normalize-primitives'

type FeedAction = {
  source: EventSource
  id: string
  timestamp: string
  actorId: number
  repository: TimelineEvent['repository']
}

const typesByAction = new Map<string, EventType>([
  ['PullRequestEvent:opened', 'pr_opened'],
  ['PullRequestEvent:reopened', 'pr_reopened'],
  ['IssuesEvent:opened', 'issue_opened'],
  ['IssuesEvent:closed', 'issue_closed'],
  ['IssuesEvent:reopened', 'issue_reopened'],
  ['PullRequestReviewEvent:submitted', 'review'],
  ['PullRequestReviewCommentEvent:created', 'review_comment'],
  ['IssueCommentEvent:created', 'issue_comment'],
  ['WatchEvent:started', 'star'],
])
const typesOfAnyAction = new Map<unknown, EventType>([
  ['PushEvent', 'push'],
  ['ReleaseEvent', 'release'],
  ['CreateEvent', 'ref_created'],
  ['DeleteEvent', 'ref_deleted'],
  ['ForkEvent', 'fork'],
])

function pullNumber(payload: JsonObject): unknown {
  return payload.number ?? object(payload.pull_request).number
}

const keyReaders = new Map<EventType, (payload: JsonObject) => unknown>([
  ['pr_opened', pullNumber],
  ['pr_merged', pullNumber],
  ['issue_opened', (payload): unknown => object(payload.issue).number],
  ['review', (payload): unknown => object(payload.review).id],
  ['review_comment', (payload): unknown => object(payload.comment).id],
  ['issue_comment', (payload): unknown => object(payload.comment).id],
])

function closedPullRequest(payload: JsonObject): EventType | undefined {
  const { merged } = object(payload.pull_request)
  if (merged === true) return 'pr_merged'
  return merged === false ? 'pr_closed' : undefined
}

function eventType(rawType: unknown, payload: JsonObject): EventType | undefined {
  const action = `${String(rawType)}:${String(payload.action)}`
  if (action === 'PullRequestEvent:closed') return closedPullRequest(payload)
  return typesByAction.get(action) ?? typesOfAnyAction.get(rawType)
}

function resourceKeyOf(type: EventType, payload: JsonObject): string | undefined {
  const read = keyReaders.get(type)
  return read && String(number(read(payload)))
}

const resourceFields = new Map<EventType, string>([
  ['review', 'review'],
  ['review_comment', 'comment'],
  ['issue_comment', 'comment'],
])

function resourceOf(
  type: EventType,
  payload: JsonObject,
  parent: JsonObject,
): JsonObject {
  const field = resourceFields.get(type)
  if (field) return object(payload[field])
  return type === 'release' ? object(payload.release ?? {}) : parent
}

function actionTimeOf(
  type: EventType,
  resourceKey: string | undefined,
  resource: JsonObject,
): unknown {
  if (type === 'pr_merged') return resource.merged_at
  if (type === 'review') return resource.submitted_at
  return resourceKey === undefined ? undefined : resource.created_at
}

function optionalNumber(value: unknown): number | undefined {
  return value === undefined ? undefined : number(value)
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function describedResource(
  payload: JsonObject,
  parent: JsonObject,
  id: unknown,
): Candidate['resource'] {
  return {
    number: optionalNumber(payload.number ?? parent.number),
    id: optionalNumber(id),
    ref: optionalText(payload.ref),
    kind: optionalText(payload.ref_type),
    before: optionalText(payload.before),
    head: optionalText(payload.head),
  }
}

function parentOf({ pull_request: pull, issue }: JsonObject): JsonObject {
  return object(pull ?? issue ?? {})
}

export function eventCandidate(
  rawType: unknown,
  payload: JsonObject,
  { source, id, timestamp, actorId, repository }: FeedAction,
): Candidate | undefined {
  const type = eventType(rawType, payload)
  if (!type) return undefined
  const resourceKey = resourceKeyOf(type, payload)
  const parent = parentOf(payload)
  const resource = resourceOf(type, payload, parent)
  const actionTime = optionalText(actionTimeOf(type, resourceKey, resource))
  const releaseId = type === 'release' ? resource.id : undefined
  const action = { repository, type, resourceKey, ref: { source, id }, actorId }
  return {
    ...action,
    authorId: resource.user ? identity(resource.user).id : undefined,
    timestamp: actionTime === undefined ? timestamp : sourceTimestamp(actionTime),
    resource: describedResource(payload, parent, releaseId),
  }
}
