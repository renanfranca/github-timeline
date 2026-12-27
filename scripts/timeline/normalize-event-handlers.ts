import { repositorySchema } from '../../src/timeline/events'
import { type JsonObject, number, object, text } from './adapters/github-rest'
import type { Evidence } from './evidence'
import {
  authored, identity, normalized, safeSubject, sourceLink, sourceTimestamp,
  type EventBase, type NormalizeContext, type NormalizedEvent,
} from './normalize-primitives'
import { WithheldResource } from './visibility'

type DetailTarget = { record: JsonObject; path: string; sufficient: boolean }
type PrType = 'pr_opened' | 'pr_merged' | 'pr_closed' | 'pr_reopened'

async function enrichDetail(evidence: Evidence, gaps: string[], target: DetailTarget): Promise<JsonObject> {
  if (target.sufficient) return target.record
  try { return { ...await evidence.detail(target.path), ...target.record } }
  catch { gaps.push('optional-detail-unavailable'); return target.record }
}

function resolvePrTransition(
  action: unknown, sourcePr: JsonObject, detail: JsonObject, timestamp: string,
): { type: PrType; actionTime: string } | string {
  if (action === 'opened') return { type: 'pr_opened', actionTime: detail.created_at ? sourceTimestamp(detail.created_at) : timestamp }
  if (action === 'reopened') return { type: 'pr_reopened', actionTime: timestamp }
  if (action === 'closed') {
    if (sourcePr.merged === true || detail.merged_at === timestamp) {
      return { type: 'pr_merged', actionTime: detail.merged_at ? sourceTimestamp(detail.merged_at) : timestamp }
    }
    if (sourcePr.merged === false || detail.merged_at === null) return { type: 'pr_closed', actionTime: timestamp }
    return 'unverified-pr-transition'
  }
  return 'unsupported-action'
}

async function normalizePullRequest(context: NormalizeContext, base: EventBase, payload: JsonObject): Promise<NormalizedEvent> {
  const gaps: string[] = []
  const sourcePr = object(payload.pull_request ?? {})
  const resourceNumber = number(payload.number ?? sourcePr.number)
  const action = payload.action
  const detail = await enrichDetail(context.evidence, gaps, {
    record: sourcePr, path: '/repos/' + base.repository.name + '/pulls/' + resourceNumber,
    sufficient: Boolean(sourcePr.title && (sourcePr.user || action === 'opened') && (action !== 'closed' || typeof sourcePr.merged === 'boolean')),
  })
  if (detail.number !== undefined && number(detail.number) !== resourceNumber) throw new WithheldResource()
  const author = detail.user ? identity(detail.user) : action === 'opened' ? base.actor : undefined
  const transition = resolvePrTransition(action, sourcePr, detail, base.timestamp)
  if (typeof transition === 'string') return { events: [], gaps: [transition] }
  if (transition.type === 'pr_opened' && author?.id !== base.actor.id) throw new WithheldResource()
  return { events: [normalized({
    ...base, type: transition.type, author, timestamp: transition.actionTime,
    resource: { number: resourceNumber }, subject: safeSubject(detail.title, 'PR #' + resourceNumber),
    url: sourceLink(detail.html_url, base.repository),
  })], gaps }
}

async function normalizeIssue(context: NormalizeContext, base: EventBase, payload: JsonObject): Promise<NormalizedEvent> {
  const actions = { opened: 'issue_opened', closed: 'issue_closed', reopened: 'issue_reopened' } as const
  const type = actions[payload.action as keyof typeof actions]
  if (!type) return { events: [], gaps: ['unsupported-action'] }
  const gaps: string[] = []
  const issue = object(payload.issue)
  const resourceNumber = number(issue.number)
  const detail = await enrichDetail(context.evidence, gaps, {
    record: issue, path: '/repos/' + base.repository.name + '/issues/' + resourceNumber, sufficient: Boolean(issue.title),
  })
  if (detail.number !== undefined && number(detail.number) !== resourceNumber || detail.pull_request) throw new WithheldResource()
  if (type === 'issue_opened' && detail.user && authored(detail.user).id !== base.actor.id) throw new WithheldResource()
  return { events: [normalized({
    ...base, type, timestamp: type === 'issue_opened' && detail.created_at ? sourceTimestamp(detail.created_at) : base.timestamp,
    resource: { number: resourceNumber }, subject: safeSubject(detail.title, 'Issue #' + resourceNumber),
    url: sourceLink(detail.html_url, base.repository),
  })], gaps }
}

function feedbackTimestamp(review: boolean, detail: JsonObject, fallback: string): string {
  if (review && detail.submitted_at) return sourceTimestamp(detail.submitted_at)
  if (!review && detail.created_at) return sourceTimestamp(detail.created_at)
  return fallback
}

async function normalizeFeedback(context: NormalizeContext, base: EventBase, rawType: string, payload: JsonObject): Promise<NormalizedEvent> {
  const review = rawType === 'PullRequestReviewEvent'
  const issue = rawType === 'IssueCommentEvent'
  if (payload.action !== (review ? 'submitted' : 'created')) return { events: [], gaps: ['unsupported-action'] }
  const gaps: string[] = []
  const prefix = '/repos/' + base.repository.name
  const rawParent = object(issue ? payload.issue : payload.pull_request)
  const rawResource = object(review ? payload.review : payload.comment)
  const resourceNumber = number(rawParent.number)
  const resourceId = number(rawResource.id)
  const parent = await enrichDetail(context.evidence, gaps, {
    record: rawParent, path: prefix + (issue ? '/issues/' : '/pulls/') + resourceNumber, sufficient: Boolean(rawParent.title),
  })
  const resourcePath = review ? '/pulls/' + resourceNumber + '/reviews/' : issue ? '/issues/comments/' : '/pulls/comments/'
  const detail = await enrichDetail(context.evidence, gaps, {
    record: rawResource, path: prefix + resourcePath + resourceId, sufficient: Boolean(rawResource.html_url),
  })
  if (detail.id !== undefined && number(detail.id) !== resourceId || detail.user && authored(detail.user).id !== base.actor.id) {
    throw new WithheldResource()
  }
  return { events: [normalized({
    ...base, type: review ? 'review' : issue ? 'issue_comment' : 'review_comment',
    timestamp: feedbackTimestamp(review, detail, base.timestamp),
    resource: { number: resourceNumber, id: resourceId, ...(review && detail.state ? { outcome: text(detail.state) } : {}) },
    subject: safeSubject(parent.title, (issue ? 'Issue #' : 'PR #') + resourceNumber),
    url: sourceLink(detail.html_url, base.repository),
  })], gaps }
}

async function normalizeRelease(context: NormalizeContext, base: EventBase, payload: JsonObject): Promise<NormalizedEvent> {
  const gaps: string[] = []
  const release = object(payload.release)
  const releaseId = number(release.id)
  const detail = await enrichDetail(context.evidence, gaps, {
    record: release, path: '/repos/' + base.repository.name + '/releases/' + releaseId,
    sufficient: Boolean(release.name || release.tag_name),
  })
  if (detail.id !== undefined && number(detail.id) !== releaseId || detail.draft === true) throw new WithheldResource()
  return { events: [normalized({
    ...base, type: 'release', resource: { id: releaseId, tag: detail.tag_name ? safeSubject(detail.tag_name) : undefined },
    subject: safeSubject(detail.name || detail.tag_name, 'Release #' + releaseId), url: sourceLink(detail.html_url, base.repository),
  })], gaps }
}

function normalizeSimpleEvent(base: EventBase, rawType: string, payload: JsonObject): NormalizedEvent {
  if (rawType === 'CreateEvent' || rawType === 'DeleteEvent') {
    const kind = payload.ref_type
    if (kind !== 'repository' && kind !== 'branch' && kind !== 'tag') return { events: [], gaps: ['unsupported-action'] }
    const refName = kind === 'repository' ? undefined : safeSubject(payload.ref)
    return { events: [normalized({
      ...base, type: rawType === 'CreateEvent' ? 'ref_created' : 'ref_deleted',
      resource: { kind, ref: refName }, subject: refName ?? base.repository.name,
    })], gaps: [] }
  }
  if (rawType === 'ForkEvent') {
    const rawFork = object(payload.forkee)
    const fork = repositorySchema.parse({ name: text(rawFork.full_name), id: number(rawFork.id) })
    return { events: [normalized({
      ...base, type: 'fork', resource: { fork }, url: 'https://github.com/' + fork.name, subject: fork.name,
    })], gaps: [] }
  }
  if (rawType === 'WatchEvent' && payload.action === 'started') {
    return { events: [normalized({ ...base, type: 'star', resource: {}, subject: base.repository.name })], gaps: [] }
  }
  return { events: [], gaps: ['unsupported-event'] }
}

export async function dispatchEvent(context: NormalizeContext, base: EventBase, rawType: string, payload: JsonObject): Promise<NormalizedEvent> {
  if (rawType === 'PullRequestEvent') return normalizePullRequest(context, base, payload)
  if (rawType === 'IssuesEvent') return normalizeIssue(context, base, payload)
  if (rawType === 'PullRequestReviewEvent' || rawType === 'PullRequestReviewCommentEvent' || rawType === 'IssueCommentEvent') {
    return normalizeFeedback(context, base, rawType, payload)
  }
  if (rawType === 'ReleaseEvent') return normalizeRelease(context, base, payload)
  return normalizeSimpleEvent(base, rawType, payload)
}
