import { subjectId, type TimelineEvent } from '../../src/timeline/events'

import {
  type GitHubRest,
  type JsonObject,
  number,
  object,
  text,
} from './adapters/github-rest'
import { Evidence } from './evidence'
import { KnownEvents } from './known-events'
import { commitFromDetail, commitFromRecord } from './normalize-commits'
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
import { hitRepository, identifyRepository } from './search-repository'
import { explicitlyPrivate, WithheldResource } from './visibility'

export type NormalizeSearchOptions = { known?: KnownEvents; evidence?: Evidence }

type Repository = TimelineEvent['repository']
type WorkItemAction = Exclude<SearchAction, 'commit'>
type Candidate = Parameters<KnownEvents['find']>[0]
type Resolution = { settled: boolean; event?: TimelineEvent }

function pullRequestOf(hit: JsonObject): JsonObject {
  return object(hit.pull_request ?? {})
}

function actionTimeOf(hit: JsonObject, action: SearchAction): unknown {
  if (action === 'commit') return object(object(hit.commit ?? {}).author ?? {}).date
  return action === 'pr_merged' ? pullRequestOf(hit).merged_at : hit.created_at
}

function participantId(value: unknown): number | undefined {
  return value ? number(object(value).id) : undefined
}

function candidateOf(hit: JsonObject, action: SearchAction): Candidate {
  const commit = action === 'commit'
  const key = commit ? text(hit.sha).toLowerCase() : String(number(hit.number))
  const author = commit ? hit.author : hit.user
  const actionTime = actionTimeOf(hit, action)
  return {
    repository: hitRepository(hit, action),
    type: action,
    resourceKey: key,
    ref: { source: 'rest-search', id: action + ':' + key },
    authorId: participantId(author),
    actorId: participantId(
      action === 'pr_merged' ? pullRequestOf(hit).merged_by : author,
    ),
    timestamp: typeof actionTime === 'string' ? actionTime : undefined,
  }
}

function resolveKnown(known: KnownEvents, candidate: Candidate): Resolution {
  if (known.excluded(candidate)) return { settled: true }
  const event = known.find(candidate)
  return { settled: event !== undefined, event }
}

function needsDetail(hit: JsonObject, action: WorkItemAction): boolean {
  if (!hit.user || !hit.title || !actionTimeOf(hit, action)) return true
  return action === 'pr_merged' && !pullRequestOf(hit).merged_by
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
  if (
    (detail.number !== undefined && number(detail.number) !== resourceNumber) ||
    (action === 'issue_opened' && detail.pull_request)
  ) {
    throw new WithheldResource()
  }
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

async function normalizeWorkItem(
  context: NormalizeContext,
  hit: JsonObject,
  action: WorkItemAction,
  repository: Repository,
): Promise<TimelineEvent> {
  const resource = { number: number(hit.number) }
  const detail = await loadWorkItemDetail(context, hit, action, repository)
  const detailTime = action === 'pr_merged' ? detail.merged_at : detail.created_at
  const label = action === 'issue_opened' ? 'Issue #' : 'PR #'
  const id = action + ':' + resource.number
  return normalized({
    id,
    type: action,
    ...participantsOf(hit, detail, action),
    timestamp: sourceTimestamp(actionTimeOf(hit, action) ?? detailTime),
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

export async function normalizeSearch(
  client: GitHubRest,
  value: unknown,
  action: SearchAction,
  options: NormalizeSearchOptions = {},
): Promise<TimelineEvent | undefined> {
  const hit = object(value)
  if (explicitlyPrivate(hit)) throw new WithheldResource()
  const { known = new KnownEvents(), evidence = new Evidence(client) } = options
  const context: NormalizeContext = { client, known, evidence }
  const candidate = candidateOf(hit, action)
  const searched = resolveKnown(known, candidate)
  if (searched.settled) return searched.event
  const repository = await identifyRepository(context, candidate.repository)
  const identified = resolveKnown(known, { ...candidate, repository })
  if (identified.settled) return identified.event
  if (action === 'commit') return normalizeCommit(context, hit, repository)
  return normalizeWorkItem(context, hit, action, repository)
}
