import { number, object, text, type JsonObject } from './adapters/github-rest'
import { enrichDetail, timeOr } from './event-detail'
import {
  authored,
  normalized,
  safeSubject,
  sourceLink,
  type EventBase,
  type EventHandler,
  type NormalizeContext,
  type NormalizedEvent,
} from './normalize-primitives'

type FeedbackKind = {
  type: 'review' | 'review_comment' | 'issue_comment'
  action: 'submitted' | 'created'
  parent: { field: 'issue' | 'pull_request'; path: string; label: string }
  resource: { field: 'review' | 'comment'; path: (parent: number) => string }
  time: 'submitted_at' | 'created_at'
}

const pullRequest = { field: 'pull_request', path: '/pulls/', label: 'PR #' } as const
const issue = { field: 'issue', path: '/issues/', label: 'Issue #' } as const

const review: FeedbackKind = {
  type: 'review',
  action: 'submitted',
  parent: pullRequest,
  resource: { field: 'review', path: (parent) => `/pulls/${parent}/reviews/` },
  time: 'submitted_at',
}
const reviewComment: FeedbackKind = {
  type: 'review_comment',
  action: 'created',
  parent: pullRequest,
  resource: { field: 'comment', path: () => '/pulls/comments/' },
  time: 'created_at',
}
const issueComment: FeedbackKind = {
  type: 'issue_comment',
  action: 'created',
  parent: issue,
  resource: { field: 'comment', path: () => '/issues/comments/' },
  time: 'created_at',
}

async function feedbackDetails(
  { evidence }: NormalizeContext,
  kind: FeedbackKind,
  { prefix, payload, gaps }: { prefix: string; payload: JsonObject; gaps: string[] },
): Promise<{ parent: JsonObject; detail: JsonObject; number: number; id: number }> {
  const rawParent = object(payload[kind.parent.field])
  const rawResource = object(payload[kind.resource.field])
  const parentNumber = number(rawParent.number)
  const id = number(rawResource.id)
  const parent = await enrichDetail(evidence, gaps, {
    record: rawParent,
    path: `${prefix}${kind.parent.path}${parentNumber}`,
    sufficient: Boolean(rawParent.title),
  })
  const detail = await enrichDetail(evidence, gaps, {
    record: rawResource,
    path: `${prefix}${kind.resource.path(parentNumber)}${id}`,
    sufficient: Boolean(rawResource.html_url),
  })
  return { parent, detail, number: parentNumber, id }
}

async function normalizeFeedback(
  context: NormalizeContext,
  base: EventBase,
  kind: FeedbackKind,
  payload: JsonObject,
): Promise<NormalizedEvent> {
  const { type, action, time } = kind
  if (payload.action !== action) return { events: [], gaps: ['unsupported-action'] }
  const gaps: string[] = []
  const prefix = '/repos/' + base.repository.name
  const request = { prefix, payload, gaps }
  const { parent, detail, ...resource } = await feedbackDetails(context, kind, request)
  if (detail.user) authored(detail.user)
  const outcome = type === 'review' && detail.state ? { outcome: text(detail.state) } : {}
  const event = normalized({
    ...base,
    type,
    timestamp: timeOr(detail[time], base.timestamp),
    resource: { ...resource, ...outcome },
    subject: safeSubject(parent.title, `${kind.parent.label}${resource.number}`),
    url: sourceLink(detail.html_url, base.repository),
  })
  return { events: [event], gaps }
}

export const normalizeReview: EventHandler = (context, base, payload) =>
  normalizeFeedback(context, base, review, payload)

export const normalizeReviewComment: EventHandler = (context, base, payload) =>
  normalizeFeedback(context, base, reviewComment, payload)

export const normalizeIssueComment: EventHandler = (context, base, payload) =>
  normalizeFeedback(context, base, issueComment, payload)
