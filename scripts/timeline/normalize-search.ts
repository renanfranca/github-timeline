import { repositorySchema, subjectId, type TimelineEvent } from '../../src/timeline/events'
import { type GitHubRest, type JsonObject, number, object, text } from './adapters/github-rest'
import { Evidence } from './evidence'
import { KnownEvents } from './known-events'
import { commitFromDetail, commitFromRecord } from './normalize-commits'
import {
  authored, identity, normalized, safeSubject, sourceLink, sourceTimestamp,
  type NormalizeContext, type SearchAction,
} from './normalize-primitives'
import { explicitlyPrivate, publicRepository, repositoryFromApiUrl, WithheldResource } from './visibility'

export type NormalizeSearchOptions = { known?: KnownEvents; evidence?: Evidence }

function buildSearchCandidate(hit: JsonObject, action: SearchAction) {
  const candidate = action === 'commit' ? object(hit.repository) : { full_name: repositoryFromApiUrl(hit.repository_url) }
  const repository = repositorySchema.parse({ name: text(candidate.full_name), ...(candidate.id ? { id: number(candidate.id) } : {}) })
  const key = action === 'commit' ? text(hit.sha).toLowerCase() : String(number(hit.number))
  const candidateAuthor = action === 'commit' ? hit.author : hit.user
  const candidateActor = action === 'pr_merged' ? object(hit.pull_request ?? {}).merged_by : candidateAuthor
  const actionTime = action === 'commit' ? object(object(hit.commit ?? {}).author ?? {}).date
    : action === 'pr_merged' ? object(hit.pull_request ?? {}).merged_at : hit.created_at
  return {
    actionTime,
    identityCandidate: {
      repository, type: action, resourceKey: key,
      ref: { source: 'rest-search' as const, id: action + ':' + key },
      authorId: candidateAuthor ? number(object(candidateAuthor).id) : undefined,
      actorId: candidateActor ? number(object(candidateActor).id) : undefined,
      timestamp: typeof actionTime === 'string' ? actionTime : undefined,
    },
  }
}

async function resolveSearchRepository(context: NormalizeContext, repoIdentity: TimelineEvent['repository']) {
  if (repoIdentity.id || context.known.repository(repoIdentity.name)) return repoIdentity
  return publicRepository(context.client, repoIdentity, context.evidence).catch(() => repoIdentity)
}

async function loadWorkItemDetail(
  context: NormalizeContext, hit: JsonObject, action: Exclude<SearchAction, 'commit'>, repository: TimelineEvent['repository'],
): Promise<JsonObject> {
  const actionTime = action === 'pr_merged' ? object(hit.pull_request ?? {}).merged_at : hit.created_at
  const resourceNumber = number(hit.number)
  const needsDetail = !hit.user || !actionTime || action === 'pr_merged' && !object(hit.pull_request ?? {}).merged_by || !hit.title
  if (!needsDetail) return {}
  const path = '/repos/' + repository.name + (action === 'issue_opened' ? '/issues/' : '/pulls/') + resourceNumber
  const detail = await context.evidence.detail(path).catch(() => ({} as JsonObject))
  if (detail.number !== undefined && number(detail.number) !== resourceNumber || action === 'issue_opened' && detail.pull_request) {
    throw new WithheldResource()
  }
  return detail
}

async function normalizeSearchWorkItem(
  context: NormalizeContext, hit: JsonObject, action: Exclude<SearchAction, 'commit'>, repository: TimelineEvent['repository'],
): Promise<TimelineEvent> {
  const resourceNumber = number(hit.number)
  const pullRequest = object(hit.pull_request ?? {})
  const detail = await loadWorkItemDetail(context, hit, action, repository)
  const author = authored(hit.user ?? detail.user)
  const actor = action === 'pr_merged' ? identity(pullRequest.merged_by ?? detail.merged_by) : author
  const actionTime = action === 'pr_merged' ? pullRequest.merged_at ?? detail.merged_at : hit.created_at ?? detail.created_at
  const label = action === 'issue_opened' ? 'Issue #' : 'PR #'
  return normalized({
    id: 'search:' + action + ':' + resourceNumber, type: action, timestamp: sourceTimestamp(actionTime), actor, author,
    relationship: actor.id === subjectId ? 'actor' : 'accepted_pr',
    repository, resource: { number: resourceNumber },
    sourceRefs: [{ source: 'rest-search', id: action + ':' + resourceNumber }],
    url: sourceLink(hit.html_url ?? detail.html_url, repository),
    subject: safeSubject(hit.title ?? detail.title, label + resourceNumber),
  })
}

export async function normalizeSearch(
  client: GitHubRest, value: unknown, action: SearchAction, options: NormalizeSearchOptions = {},
): Promise<TimelineEvent | undefined> {
  const hit = object(value)
  if (explicitlyPrivate(hit)) throw new WithheldResource()
  const context: NormalizeContext = { client, known: options.known ?? new KnownEvents(), evidence: options.evidence ?? new Evidence(client) }
  const { actionTime, identityCandidate } = buildSearchCandidate(hit, action)
  if (context.known.excluded(identityCandidate)) return
  const accepted = context.known.find(identityCandidate)
  if (accepted) return accepted
  const repository = await resolveSearchRepository(context, identityCandidate.repository)
  if (context.known.excluded({ ...identityCandidate, repository })) return
  const resolved = context.known.find({ ...identityCandidate, repository })
  if (resolved) return resolved
  if (action === 'commit') {
    if (hit.author && hit.commit && typeof actionTime === 'string') return commitFromRecord(hit, repository, 'rest-search', context.known)
    return commitFromDetail(context, repository, text(hit.sha), 'rest-search')
  }
  return normalizeSearchWorkItem(context, hit, action, repository)
}
