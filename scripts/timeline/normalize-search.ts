import { subjectId, type TimelineEvent } from '../../src/timeline/events'

import {
  type GitHubRest,
  type JsonObject,
  number,
  object,
  text,
} from './adapters/github-rest'
import { commitFromDetail, commitFromRecord } from './commit-record'
import type { Candidate, KnownEvents } from './known-events'
import { contextOf, type ContextOptions } from './normalize-context'
import {
  authored,
  identity,
  normalized,
  safeSubject,
  sourceLink,
  sourceTimestamp,
  type NormalizeContext,
  type SearchAction,
} from './normalize-primitives'
import { actionTimeOf, candidateOf, pullRequestOf } from './search-candidate'
import { identifyRepository } from './search-repository'
import { explicitlyPrivate, WithheldResource } from './visibility'

export type NormalizeSearchOptions = ContextOptions

type Repository = TimelineEvent['repository']
type WorkItemAction = Exclude<SearchAction, 'commit'>
type Resolution = { settled: boolean; event?: TimelineEvent }

function resolveKnown(known: KnownEvents, candidate: Candidate): Resolution {
  if (known.excluded(candidate)) return { settled: true }
  const event = known.find(candidate)
  return { settled: event !== undefined, event }
}

function needsDetail(hit: JsonObject, action: WorkItemAction): boolean {
  if (!hit.user || !hit.title || !actionTimeOf(hit, action)) return true
  return action === 'pr_merged' && !pullRequestOf(hit).merged_by
}

function describesAnother(
  detail: JsonObject,
  action: WorkItemAction,
  expected: number,
): boolean {
  if (detail.number !== undefined && number(detail.number) !== expected) return true
  return action === 'issue_opened' && Boolean(detail.pull_request)
}

async function loadWorkItemDetail(
  context: NormalizeContext,
  hit: JsonObject,
  action: WorkItemAction,
  repository: Repository,
): Promise<JsonObject> {
  if (!needsDetail(hit, action)) return {}
  const resourceNumber = number(hit.number)
  const collection = action === 'issue_opened' ? '/issues/' : '/pulls/'
  const path = '/repos/' + repository.name + collection + resourceNumber
  const detail = await context.evidence.detail(path).catch((): JsonObject => ({}))
  if (describesAnother(detail, action, resourceNumber)) throw new WithheldResource()
  return detail
}

type Participants = Pick<TimelineEvent, 'actor' | 'author' | 'relationship'>

function participantsOf(
  hit: JsonObject,
  detail: JsonObject,
  action: WorkItemAction,
): Participants {
  const author = authored(hit.user ?? detail.user)
  if (action !== 'pr_merged') return { actor: author, author, relationship: 'actor' }
  const actor = identity(pullRequestOf(hit).merged_by ?? detail.merged_by)
  return {
    actor,
    author,
    relationship: actor.id === subjectId ? 'actor' : 'accepted_pr',
  }
}

function workItemTime(
  hit: JsonObject,
  detail: JsonObject,
  action: WorkItemAction,
): string {
  const detailTime = action === 'pr_merged' ? detail.merged_at : detail.created_at
  return sourceTimestamp(actionTimeOf(hit, action) ?? detailTime)
}

async function normalizeWorkItem(
  context: NormalizeContext,
  hit: JsonObject,
  action: WorkItemAction,
  repository: Repository,
): Promise<TimelineEvent> {
  const resource = { number: number(hit.number) }
  const detail = await loadWorkItemDetail(context, hit, action, repository)
  const label = action === 'issue_opened' ? 'Issue #' : 'PR #'
  const id = action + ':' + resource.number
  return normalized({
    id,
    type: action,
    ...participantsOf(hit, detail, action),
    timestamp: workItemTime(hit, detail, action),
    repository,
    resource,
    sourceRefs: [{ source: 'rest-search', id }],
    url: sourceLink(hit.html_url ?? detail.html_url, repository),
    subject: safeSubject(hit.title ?? detail.title, label + resource.number),
  })
}

async function normalizeCommit(
  context: NormalizeContext,
  hit: JsonObject,
  repository: Repository,
): Promise<TimelineEvent | undefined> {
  if (hit.author && typeof actionTimeOf(hit, 'commit') === 'string') {
    return commitFromRecord(hit, repository, 'rest-search', context.known)
  }
  return commitFromDetail(context, repository, text(hit.sha), 'rest-search')
}

function normalizeHit(
  context: NormalizeContext,
  hit: JsonObject,
  action: SearchAction,
  repository: Repository,
): Promise<TimelineEvent | undefined> {
  if (action === 'commit') return normalizeCommit(context, hit, repository)
  return normalizeWorkItem(context, hit, action, repository)
}

export async function normalizeSearch(
  client: GitHubRest,
  value: unknown,
  action: SearchAction,
  options: NormalizeSearchOptions = {},
): Promise<TimelineEvent | undefined> {
  const hit = object(value)
  if (explicitlyPrivate(hit)) throw new WithheldResource()
  const context = contextOf(client, options)
  const { known } = context
  const candidate = candidateOf(hit, action)
  const searched = resolveKnown(known, candidate)
  if (searched.settled) return searched.event
  const repository = await identifyRepository(context, candidate.repository)
  const identified = resolveKnown(known, { ...candidate, repository })
  if (identified.settled) return identified.event
  return normalizeHit(context, hit, action, repository)
}
