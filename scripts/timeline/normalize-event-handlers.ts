import { repositorySchema, type TimelineEvent } from '../../src/timeline/events'

import { number, object, text, type JsonObject } from './adapters/github-rest'
import { enrichDetail } from './event-detail'
import {
  normalizeIssueComment,
  normalizeReview,
  normalizeReviewComment,
} from './normalize-feedback'
import {
  normalized,
  safeSubject,
  sourceLink,
  type EventBase,
  type EventHandler,
  type NormalizeContext,
  type NormalizedEvent,
} from './normalize-primitives'
import { normalizeIssue, normalizePullRequest } from './normalize-work-items'
import { WithheldResource } from './visibility'

type SimpleHandler = (...details: Parameters<EventHandler>) => NormalizedEvent

async function normalizeRelease(
  { evidence }: NormalizeContext,
  base: EventBase,
  payload: JsonObject,
): Promise<NormalizedEvent> {
  const gaps: string[] = []
  const release = object(payload.release)
  const id = number(release.id)
  const detail = await enrichDetail(evidence, gaps, {
    record: release,
    path: `/repos/${base.repository.name}/releases/${id}`,
    sufficient: Boolean(release.name || release.tag_name),
  })
  if (detail.draft === true) throw new WithheldResource()
  return { events: [releaseEvent(base, id, detail)], gaps }
}

function releaseEvent(base: EventBase, id: number, detail: JsonObject): TimelineEvent {
  const { name, tag_name: tag, html_url: link } = detail
  return normalized({
    ...base,
    type: 'release',
    resource: { id, tag: tag ? safeSubject(tag) : undefined },
    subject: safeSubject(name || tag, `Release #${id}`),
    url: sourceLink(link, base.repository),
  })
}

type RefKind = 'repository' | 'branch' | 'tag'

function isRefKind(value: unknown): value is RefKind {
  return value === 'repository' || value === 'branch' || value === 'tag'
}

const normalizeRef =
  (type: 'ref_created' | 'ref_deleted'): SimpleHandler =>
  (_, base, payload) => {
    const kind = payload.ref_type
    if (!isRefKind(kind)) return { events: [], gaps: ['unsupported-action'] }
    const ref = kind === 'repository' ? undefined : safeSubject(payload.ref)
    const subject = ref ?? base.repository.name
    const event = normalized({ ...base, type, resource: { kind, ref }, subject })
    return { events: [event], gaps: [] }
  }

const normalizeFork: SimpleHandler = (_, base, payload) => {
  const raw = object(payload.forkee)
  const fork = repositorySchema.parse({ name: text(raw.full_name), id: number(raw.id) })
  const url = 'https://github.com/' + fork.name
  const facts = { type: 'fork' as const, resource: { fork }, url, subject: fork.name }
  return { events: [normalized({ ...base, ...facts })], gaps: [] }
}

const normalizeStar: SimpleHandler = (_, base, payload) => {
  if (payload.action !== 'started') return { events: [], gaps: ['unsupported-event'] }
  const facts = { type: 'star' as const, resource: {}, subject: base.repository.name }
  return { events: [normalized({ ...base, ...facts })], gaps: [] }
}

const handlers = new Map<unknown, EventHandler | SimpleHandler>([
  ['PullRequestEvent', normalizePullRequest],
  ['IssuesEvent', normalizeIssue],
  ['PullRequestReviewEvent', normalizeReview],
  ['PullRequestReviewCommentEvent', normalizeReviewComment],
  ['IssueCommentEvent', normalizeIssueComment],
  ['ReleaseEvent', normalizeRelease],
  ['CreateEvent', normalizeRef('ref_created')],
  ['DeleteEvent', normalizeRef('ref_deleted')],
  ['ForkEvent', normalizeFork],
  ['WatchEvent', normalizeStar],
])

export async function dispatchEvent(
  context: NormalizeContext,
  base: EventBase,
  rawType: unknown,
  payload: JsonObject,
): Promise<NormalizedEvent> {
  const handler = handlers.get(rawType)
  if (!handler) return { events: [], gaps: ['unsupported-event'] }
  return handler(context, base, payload)
}
