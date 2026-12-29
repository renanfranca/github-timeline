import type { TimelineEvent } from '../../src/timeline/events'

import { number, object, type JsonObject } from './adapters/github-rest'
import { enrichDetail, timeOr } from './event-detail'
import {
  authored,
  identity,
  normalized,
  safeSubject,
  sourceLink,
  type EventBase,
  type NormalizeContext,
  type NormalizedEvent,
} from './normalize-primitives'
import { WithheldResource } from './visibility'

type PullRequestType = 'pr_opened' | 'pr_merged' | 'pr_closed' | 'pr_reopened'
type Transition = { type: PullRequestType; timestamp: string }

const issueTypes = new Map<unknown, 'issue_opened' | 'issue_closed' | 'issue_reopened'>([
  ['opened', 'issue_opened'],
  ['closed', 'issue_closed'],
  ['reopened', 'issue_reopened'],
])

function closure(
  merged: unknown,
  mergedAt: unknown,
  timestamp: string,
): Transition | string {
  if (merged === true || mergedAt === timestamp) {
    return { type: 'pr_merged', timestamp: timeOr(mergedAt, timestamp) }
  }
  if (merged === false || mergedAt === null) return { type: 'pr_closed', timestamp }
  return 'unverified-pr-transition'
}

function transitionOf(
  { action, pull_request: pull }: JsonObject,
  detail: JsonObject,
  timestamp: string,
): Transition | string {
  if (action === 'opened') {
    return { type: 'pr_opened', timestamp: timeOr(detail.created_at, timestamp) }
  }
  if (action === 'reopened') return { type: 'pr_reopened', timestamp }
  if (action !== 'closed') return 'unsupported-action'
  return closure(object(pull ?? {}).merged, detail.merged_at, timestamp)
}

function describesPullRequest(action: unknown, pull: JsonObject): boolean {
  if (!pull.title) return false
  if (action === 'opened') return true
  return Boolean(pull.user) && (action !== 'closed' || typeof pull.merged === 'boolean')
}

function pullRequestAuthor(
  action: unknown,
  { user }: JsonObject,
  actor: TimelineEvent['actor'],
): TimelineEvent['author'] {
  if (user) return identity(user)
  return action === 'opened' ? actor : undefined
}

function refuseOpeningByOthers(action: unknown, { user }: JsonObject): void {
  if (action === 'opened' && user) authored(user)
}

function describedItem(
  { repository }: EventBase,
  detail: JsonObject,
  { label, number }: { label: string; number: number },
): Pick<EventBase, 'url'> & { subject: string; resource: { number: number } } {
  return {
    resource: { number },
    subject: safeSubject(detail.title, `${label} #${number}`),
    url: sourceLink(detail.html_url, repository),
  }
}

async function pullRequestDetail(
  { evidence }: NormalizeContext,
  { repository }: EventBase,
  { action }: JsonObject,
  { pull, number: expected }: { pull: JsonObject; number: number },
): Promise<{ detail: JsonObject; gaps: string[] }> {
  const gaps: string[] = []
  const detail = await enrichDetail(evidence, gaps, {
    record: pull,
    path: `/repos/${repository.name}/pulls/${expected}`,
    sufficient: describesPullRequest(action, pull),
  })
  if (detail.number !== undefined && number(detail.number) !== expected) {
    throw new WithheldResource()
  }
  return { detail, gaps }
}

export async function normalizePullRequest(
  context: NormalizeContext,
  base: EventBase,
  payload: JsonObject,
): Promise<NormalizedEvent> {
  const { action } = payload
  const pull = object(payload.pull_request ?? {})
  const item = { label: 'PR', number: number(payload.number ?? pull.number) }
  const found = { pull, number: item.number }
  const { detail, gaps } = await pullRequestDetail(context, base, payload, found)
  const author = pullRequestAuthor(action, detail, base.actor)
  const transition = transitionOf(payload, detail, base.timestamp)
  if (typeof transition === 'string') return { events: [], gaps: [transition] }
  refuseOpeningByOthers(action, detail)
  const facts = { ...transition, author, ...describedItem(base, detail, item) }
  return { events: [normalized({ ...base, ...facts })], gaps }
}

export async function normalizeIssue(
  { evidence }: NormalizeContext,
  base: EventBase,
  payload: JsonObject,
): Promise<NormalizedEvent> {
  const { action } = payload
  const type = issueTypes.get(action)
  if (!type) return { events: [], gaps: ['unsupported-action'] }
  const gaps: string[] = []
  const issue = object(payload.issue)
  const item = { label: 'Issue', number: number(issue.number) }
  const detail = await enrichDetail(evidence, gaps, {
    record: issue,
    path: `/repos/${base.repository.name}/issues/${item.number}`,
    sufficient: Boolean(issue.title),
  })
  if (detail.pull_request) throw new WithheldResource()
  refuseOpeningByOthers(action, detail)
  const openedAt = action === 'opened' ? detail.created_at : undefined
  const timestamp = timeOr(openedAt, base.timestamp)
  const facts = { type, timestamp, ...describedItem(base, detail, item) }
  return { events: [normalized({ ...base, ...facts })], gaps }
}
