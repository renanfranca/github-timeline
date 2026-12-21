import { Temporal } from '@js-temporal/polyfill'
import { localDate } from '../../src/timeline/calendar'
import { eventSchema, logicalId, publicIdentity, subjectId, type TimelineEvent, type Source, type EventType, repositorySchema } from '../../src/timeline/events'
import { type GitHubRest, type JsonObject, object, text, number, array, nextPage } from './adapters/github-rest'
import { publicRepository, repositoryFromApiUrl, verifiedLink, WithheldResource, confirmedUnavailable, explicitlyPrivate } from './visibility'

import { Evidence } from './evidence'
import { parseSourceJson } from './adapters/source-store'
import { KnownEvents } from './known-events'

export function identity(value: unknown) {
  const raw = object(value)
  return publicIdentity.parse({ id: number(raw.id), login: raw.login })
}
export function authored(value: unknown) {
  const author = identity(value)
  if (author.id !== subjectId) throw new WithheldResource()
  return author
}

export function safeSubject(value: unknown, fallback?: string): string {
  if (fallback && (typeof value !== 'string' || !value.trim() || value.length > 1000000)) return fallback
  if (typeof value !== 'string' || value.length > 1000000) throw new WithheldResource()
  const subject = value.trim().slice(0, 1000)
  if (!subject && fallback) return fallback
  if (!subject) throw new WithheldResource()
  return subject
}

export function normalized(raw: Omit<TimelineEvent, 'id' | 'localDate'> & { id: string }): TimelineEvent {
  const event = eventSchema.parse({ ...raw, localDate: localDate(raw.timestamp) })
  return { ...event, id: logicalId(event) }
}

type SearchAction = 'pr_opened' | 'pr_merged' | 'issue_opened' | 'commit'
export async function normalizeSearch(client: GitHubRest, value: unknown, action: SearchAction, known = new KnownEvents(), evidence = new Evidence(client)): Promise<TimelineEvent | undefined> {
  const hit = object(value)
  if (explicitlyPrivate(hit)) throw new WithheldResource()
  const candidate = action === 'commit' ? object(hit.repository) : { full_name: repositoryFromApiUrl(hit.repository_url) }
  const repoIdentity = repositorySchema.parse({ name: text(candidate.full_name), ...(candidate.id ? { id: number(candidate.id) } : {}) })
  const key = action === 'commit' ? text(hit.sha).toLowerCase() : String(number(hit.number))
  const candidateAuthor = action === 'commit' ? hit.author : hit.user
  const candidateActor = action === 'pr_merged' ? object(hit.pull_request ?? {}).merged_by : candidateAuthor
  const actionTime = action === 'commit' ? object(object(hit.commit ?? {}).author ?? {}).date : action === 'pr_merged' ? object(hit.pull_request ?? {}).merged_at : hit.created_at
  const identityCandidate = {
    repository: repoIdentity, type: action, resourceKey: key,
    ref: { source: 'rest-search' as const, id: action + ':' + key },
    authorId: candidateAuthor ? number(object(candidateAuthor).id) : undefined,
    actorId: candidateActor ? number(object(candidateActor).id) : undefined,
    timestamp: typeof actionTime === 'string' ? actionTime : undefined,
  }
  if (known.excluded(identityCandidate)) return
  const accepted = known.find(identityCandidate)
  if (accepted) return accepted
  const repository = repoIdentity.id ? repoIdentity : (known.repository(repoIdentity.name) ? repoIdentity : await publicRepository(client, repoIdentity, evidence).catch(() => repoIdentity))
  if (known.excluded({ ...identityCandidate, repository })) return
  const resolved = known.find({ ...identityCandidate, repository })
  if (resolved) return resolved
  const prefix = '/repos/' + repository.name
  if (action === 'commit') {
    if (hit.author && hit.commit && typeof actionTime === 'string') return commitFromRecord(hit, repository, 'rest-search', known)
    return commitFromDetail(client, repository, text(hit.sha), 'rest-search', known, evidence)
  }
  const resourceNumber = number(hit.number)
  const needsDetail = !hit.user || !actionTime || action === 'pr_merged' && !object(hit.pull_request ?? {}).merged_by || !hit.title
  const detail = needsDetail ? await evidence.detail(prefix + (action === 'issue_opened' ? '/issues/' : '/pulls/') + resourceNumber).catch(() => ({} as JsonObject)) : {}
  if (detail.number !== undefined && number(detail.number) !== resourceNumber || action === 'issue_opened' && detail.pull_request) throw new WithheldResource()
  const author = authored(hit.user ?? detail.user)
  const actor = action === 'pr_merged' ? identity(object(hit.pull_request ?? {}).merged_by ?? detail.merged_by) : author
  const timestamp = sourceTimestamp(actionTime ?? (action === 'pr_merged' ? detail.merged_at : detail.created_at))
  return normalized({
    id: 'search:' + action + ':' + resourceNumber, type: action, timestamp, actor, author,
    relationship: actor.id === subjectId ? 'actor' : 'accepted_pr',
    repository, resource: { number: resourceNumber },
    sourceRefs: [{ source: 'rest-search', id: action + ':' + resourceNumber }],
    url: sourceLink(hit.html_url ?? detail.html_url, repository), subject: safeSubject(hit.title ?? detail.title, (action === 'issue_opened' ? 'Issue #' : 'PR #') + resourceNumber),
  })
}

function sourceLink(value: unknown, repository: TimelineEvent['repository']): string {
  try { return verifiedLink(value, repository) } catch { return 'https://github.com/' + repository.name }
}

function commitFromRecord(detail: JsonObject, repository: TimelineEvent['repository'], source: Source, known: KnownEvents): TimelineEvent | undefined {
  const sha = text(detail.sha).toLowerCase()
  const author = authored(detail.author)
  const commit = object(detail.commit)
  const timestamp = sourceTimestamp(object(commit.author).date)
  const candidate = { repository, type: 'commit' as const, resourceKey: sha, ref: { source, id: 'commit:' + sha }, authorId: subjectId, timestamp }
  if (known.excluded(candidate)) return
  const accepted = known.find(candidate)
  if (accepted) return accepted
  return normalized({
    id: 'commit:' + sha, type: 'commit', timestamp,
    actor: author, author, relationship: 'author', repository, resource: { sha },
    sourceRefs: [candidate.ref], url: sourceLink(detail.html_url, repository),
    subject: safeSubject(typeof commit.message === 'string' ? commit.message.split(/\r?\n/, 1)[0] : commit.message, 'Commit ' + sha),
  })
}

export async function commitFromDetail(client: GitHubRest, repository: TimelineEvent['repository'], sha: string, source: Source, known = new KnownEvents(), evidence = new Evidence(client)): Promise<TimelineEvent | undefined> {
  if (!/^[a-f0-9]{40,64}$/i.test(sha)) throw new WithheldResource()
  const candidate = { repository, type: 'commit' as const, resourceKey: sha.toLowerCase(), ref: { source, id: 'commit:' + sha }, authorId: subjectId }
  if (known.excluded(candidate)) return
  const accepted = known.find(candidate)
  if (accepted) return accepted
  const detail = await evidence.detail('/repos/' + repository.name + '/commits/' + sha)
  if (text(detail.sha).toLowerCase() !== sha.toLowerCase()) throw new WithheldResource()
  return commitFromRecord(detail, repository, source, known)
}

async function comparePushCommits(client: GitHubRest, repository: TimelineEvent['repository'], payload: JsonObject, known: KnownEvents, evidence: Evidence): Promise<NormalizedEvent> {
  const before = payload.before
  const head = payload.head
  const usable = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{40,64}$/i.test(value) && !/^0+$/.test(value)
  if (!usable(before) || !usable(head) || before === head) return { events: [], gaps: ['push-compare-unavailable'] }
  const events: TimelineEvent[] = []
  const gaps = new Set<string>()
  const seen = new Set<string>()
  try {
    let next: string | undefined = '/repos/' + repository.name + '/compare/' + before + '...' + head + '?per_page=100'
    let expected = 0
    for (let page = 0; next && page < 3; page++) {
      const response = await client.request(next, true)
      const result = object(response.body)
      evidence.comparison(next, result, response.capturedAt)
      if (typeof result.total_commits !== 'number' || !Number.isSafeInteger(result.total_commits) || result.total_commits < 0) throw new Error('Invalid comparison count')
      expected = Math.max(expected, result.total_commits)
      if (result.status !== 'ahead') gaps.add('push-compare-diverged')
      for (const value of array(result.commits)) {
        try {
          const detail = object(value)
          const sha = text(detail.sha).toLowerCase()
          if (!usable(sha) || seen.has(sha)) { gaps.add('push-compare-invalid-commit'); continue }
          seen.add(sha)
          if (!detail.author) { gaps.add('push-compare-unattributed'); continue }
          if (identity(detail.author).id !== subjectId) continue
          const event = commitFromRecord(detail, repository, 'rest-events', known)
          if (event) events.push(event)
        } catch { gaps.add('push-compare-invalid-commit') }
      }
      next = nextPage(response.headers, next)
    }
    if (expected > 300 && seen.size >= 300) gaps.add('push-compare-capacity-limit')
    else if (next || seen.size !== expected || expected > 0 && !seen.has(head.toLowerCase())) gaps.add('unverified-commit-comparison')
  } catch (error) {
    gaps.add(confirmedUnavailable(error) ? 'push-compare-unavailable' : 'unverified-commit-comparison')
  }
  return { events, gaps: [...gaps] }
}

type EventSource = Exclude<Source, 'rest-search'>
export type NormalizedEvent = { events: TimelineEvent[]; gaps: string[] }

function eventId(value: unknown): string {
  const id = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : text(value)
  if (!/^\d+$/.test(id)) throw new WithheldResource()
  return id
}

export function sourceTimestamp(value: unknown): string {
  const timestamp = text(value).replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?) UTC$/, '$1T$2Z')
  return timestamp.endsWith('Z') ? timestamp : Temporal.Instant.from(timestamp).toString()
}

export async function normalizeEvent(client: GitHubRest, value: unknown, source: EventSource, known = new KnownEvents(), comparePush = false, evidence = new Evidence(client)): Promise<NormalizedEvent> {
  const raw = object(value)
  if (explicitlyPrivate(raw)) throw new WithheldResource()
  const rawActor = object(raw.actor)
  let actor
  if (source === 'gharchive' && (rawActor.id === null || rawActor.id === undefined) && typeof rawActor.login === 'string' && rawActor.login.toLowerCase() === 'renanfranca') {
    const resolved = await client.detail('/users/renanfranca')
    if (resolved.created_at !== '2013-11-22T16:03:44Z') throw new WithheldResource()
    actor = authored(resolved)
  } else {
    actor = authored(rawActor)
  }
  const repo = object(raw.repo)
  const repoIdentity = repositorySchema.parse({ name: text(repo.name), ...(repo.id ? { id: number(repo.id) } : {}) })
  const timestamp = sourceTimestamp(raw.created_at)
  const id = eventId(raw.id)
  const payload = object(typeof raw.payload === 'string' ? parseSourceJson(raw.payload) : raw.payload)
  let type: EventType | undefined
  let key: string | undefined
  if (raw.type === 'PullRequestEvent') {
    if (payload.action === 'opened') type = 'pr_opened'
    if (payload.action === 'reopened') type = 'pr_reopened'
    if (payload.action === 'closed') {
      const merged = object(payload.pull_request).merged
      if (merged === true) type = 'pr_merged'
      if (merged === false) type = 'pr_closed'
    }
    if (type === 'pr_opened' || type === 'pr_merged') key = String(number(payload.number ?? object(payload.pull_request).number))
  } else if (raw.type === 'IssuesEvent') {
    if (payload.action === 'opened') {
      type = 'issue_opened'
      key = String(number(object(payload.issue).number))
    }
    if (payload.action === 'closed') type = 'issue_closed'
    if (payload.action === 'reopened') type = 'issue_reopened'
  } else if (raw.type === 'PullRequestReviewEvent' && payload.action === 'submitted') {
    type = 'review'
    key = String(number(object(payload.review).id))
  } else if (raw.type === 'PullRequestReviewCommentEvent' && payload.action === 'created') {
    type = 'review_comment'
    key = String(number(object(payload.comment).id))
  } else if (raw.type === 'IssueCommentEvent' && payload.action === 'created') {
    type = 'issue_comment'
    key = String(number(object(payload.comment).id))
  } else if (raw.type === 'PushEvent') type = 'push'
  else if (raw.type === 'ReleaseEvent') type = 'release'
  else if (raw.type === 'CreateEvent') type = 'ref_created'
  else if (raw.type === 'DeleteEvent') type = 'ref_deleted'
  else if (raw.type === 'ForkEvent') type = 'fork'
  else if (raw.type === 'WatchEvent' && payload.action === 'started') type = 'star'
  const parent = object(payload.pull_request ?? payload.issue ?? {})
  const resource = object(type === 'review' ? payload.review ?? {} :
    type === 'review_comment' || type === 'issue_comment' ? payload.comment ?? {} : type === 'release' ? payload.release ?? {} : parent)
  const parentNumber = payload.number ?? parent.number
  const resourceIdentity = {
    number: parentNumber === undefined ? undefined : number(parentNumber),
    id: resource.id !== undefined && (type === 'review' || type === 'review_comment' || type === 'issue_comment' || type === 'release') ? number(resource.id) : undefined,
    ref: typeof payload.ref === 'string' ? payload.ref : undefined,
    kind: typeof payload.ref_type === 'string' ? payload.ref_type : undefined,
    before: typeof payload.before === 'string' ? payload.before : undefined,
    head: typeof payload.head === 'string' ? payload.head : undefined,
  }
  const actionTime = type === 'pr_merged' ? resource.merged_at : type === 'review' ? resource.submitted_at
    : key === undefined ? undefined : resource.created_at
  const candidate = type ? {
    repository: repoIdentity, type, resourceKey: key, resource: resourceIdentity, ref: { source, id }, actorId: actor.id,
    authorId: resource.user ? identity(resource.user).id : undefined,
    timestamp: typeof actionTime === 'string' ? sourceTimestamp(actionTime) : timestamp,
  } : undefined
  const excluded = candidate ? known.excluded(candidate) : false
  if (excluded && type !== 'push') return { events: [], gaps: [] }
  let accepted = candidate ? known.find(candidate) : undefined
  if (accepted && type !== 'push') return { events: [accepted], gaps: [] }
  const repository = accepted?.repository ?? repoIdentity
  const suppressed = excluded || (candidate ? known.excluded({ ...candidate, repository }) : false)
  if (suppressed && type !== 'push') return { events: [], gaps: [] }
  if (!accepted && !suppressed && candidate) accepted = known.find({ ...candidate, repository })
  if (accepted && type !== 'push') return { events: [accepted], gaps: [] }
  const base = {
    id: 'event:' + id,
    timestamp, actor, relationship: 'actor' as const, repository,
    sourceRefs: [{ source, id }],
    url: 'https://github.com/' + repository.name,
  }
  if (raw.type === 'PushEvent') {
    const ref = safeSubject(payload.ref)
    const events = suppressed ? [] : [accepted ?? normalized({
      ...base, type: 'push', resource: { ref, before: payload.before ? text(payload.before) : undefined, head: payload.head ? text(payload.head) : undefined },
      subject: ref,
    })]
    const gaps: string[] = []
    if (Array.isArray(payload.commits)) {
      for (const rawCommit of payload.commits) {
        try {
          const rawChild = object(rawCommit)
          const commit = rawChild.author && object(rawChild.author).id && rawChild.commit
            ? commitFromRecord(rawChild, repository, source, known)
            : await commitFromDetail(client, repository, text(rawChild.sha), source, known, evidence)
          if (commit) events.push(commit)
        }
        catch (error) {
          if (!confirmedUnavailable(error)) gaps.push('commit-detail-unavailable')
        }
      }
    }
    if (comparePush && !known.completedPushes.has(id)) {
      const compared = await comparePushCommits(client, repository, payload, known, evidence)
      events.push(...compared.events)
      gaps.push(...compared.gaps)
    }
    return { events, gaps }
  }
  const prefix = '/repos/' + repository.name
  const gaps: string[] = []
  const enrich = async (record: JsonObject, path: string, sufficient: boolean) => {
    if (sufficient) return record
    try { return { ...await evidence.detail(path), ...record } }
    catch { gaps.push('optional-detail-unavailable'); return record }
  }
  if (raw.type === 'PullRequestEvent') {
    const sourcePr = object(payload.pull_request ?? {})
    const resourceNumber = number(payload.number ?? sourcePr.number)
    const action = payload.action
    const detail = await enrich(sourcePr, prefix + '/pulls/' + resourceNumber,
      Boolean(sourcePr.title && (sourcePr.user || action === 'opened') && (action !== 'closed' || typeof sourcePr.merged === 'boolean')))
    if (detail.number !== undefined && number(detail.number) !== resourceNumber) throw new WithheldResource()
    const author = detail.user ? identity(detail.user) : action === 'opened' ? actor : undefined
    let type: 'pr_opened' | 'pr_merged' | 'pr_closed' | 'pr_reopened'
    let actionTime = timestamp
    if (action === 'opened') {
      type = 'pr_opened'
      if (author?.id !== actor.id) throw new WithheldResource()
      if (detail.created_at) actionTime = sourceTimestamp(detail.created_at)
    } else if (action === 'reopened') type = 'pr_reopened'
    else if (action === 'closed') {
      if (sourcePr.merged === true || detail.merged_at === timestamp) {
        type = 'pr_merged'
        if (detail.merged_at) actionTime = sourceTimestamp(detail.merged_at)
      } else if (sourcePr.merged === false || detail.merged_at === null) type = 'pr_closed'
      else return { events: [], gaps: ['unverified-pr-transition'] }
    } else return { events: [], gaps: ['unsupported-action'] }
    return { events: [normalized({
      ...base, type, author, timestamp: actionTime,
      resource: { number: resourceNumber }, subject: safeSubject(detail.title, 'PR #' + resourceNumber), url: sourceLink(detail.html_url, repository),
    })], gaps }
  }
  if (raw.type === 'IssuesEvent') {
    const actions = { opened: 'issue_opened', closed: 'issue_closed', reopened: 'issue_reopened' } as const
    const type = actions[payload.action as keyof typeof actions]
    if (!type) return { events: [], gaps: ['unsupported-action'] }
    const issue = object(payload.issue)
    const resourceNumber = number(issue.number)
    const detail = await enrich(issue, prefix + '/issues/' + resourceNumber, Boolean(issue.title))
    if (detail.number !== undefined && number(detail.number) !== resourceNumber || detail.pull_request) throw new WithheldResource()
    if (type === 'issue_opened' && detail.user && authored(detail.user).id !== actor.id) throw new WithheldResource()
    return { events: [normalized({
      ...base, type, timestamp: type === 'issue_opened' && detail.created_at ? sourceTimestamp(detail.created_at) : timestamp,
      resource: { number: resourceNumber }, subject: safeSubject(detail.title, 'Issue #' + resourceNumber), url: sourceLink(detail.html_url, repository),
    })], gaps }
  }
  if (raw.type === 'PullRequestReviewEvent' || raw.type === 'PullRequestReviewCommentEvent' || raw.type === 'IssueCommentEvent') {
    const review = raw.type === 'PullRequestReviewEvent'
    const issue = raw.type === 'IssueCommentEvent'
    if (payload.action !== (review ? 'submitted' : 'created')) return { events: [], gaps: ['unsupported-action'] }
    const rawParent = object(issue ? payload.issue : payload.pull_request)
    const rawResource = object(review ? payload.review : payload.comment)
    const resourceNumber = number(rawParent.number)
    const resourceId = number(rawResource.id)
    const parent = await enrich(rawParent, prefix + (issue ? '/issues/' : '/pulls/') + resourceNumber, Boolean(rawParent.title))
    const resourcePath = review ? '/pulls/' + resourceNumber + '/reviews/' : issue ? '/issues/comments/' : '/pulls/comments/'
    const detail = await enrich(rawResource, prefix + resourcePath + resourceId, Boolean(rawResource.html_url))
    if (detail.id !== undefined && number(detail.id) !== resourceId || detail.user && authored(detail.user).id !== actor.id) throw new WithheldResource()
    return { events: [normalized({
      ...base, type: review ? 'review' : issue ? 'issue_comment' : 'review_comment',
      timestamp: review && detail.submitted_at ? sourceTimestamp(detail.submitted_at) : !review && detail.created_at ? sourceTimestamp(detail.created_at) : timestamp,
      resource: { number: resourceNumber, id: resourceId, ...(review && detail.state ? { outcome: text(detail.state) } : {}) },
      subject: safeSubject(parent.title, (issue ? 'Issue #' : 'PR #') + resourceNumber), url: sourceLink(detail.html_url, repository),
    })], gaps }
  }
  if (raw.type === 'ReleaseEvent') {
    const release = object(payload.release)
    const releaseId = number(release.id)
    const detail = await enrich(release, prefix + '/releases/' + releaseId, Boolean(release.name || release.tag_name))
    if (detail.id !== undefined && number(detail.id) !== releaseId || detail.draft === true) throw new WithheldResource()
    return { events: [normalized({
      ...base, type: 'release', resource: { id: releaseId, tag: detail.tag_name ? safeSubject(detail.tag_name) : undefined },
      subject: safeSubject(detail.name || detail.tag_name, 'Release #' + releaseId), url: sourceLink(detail.html_url, repository),
    })], gaps }
  }
  if (raw.type === 'CreateEvent' || raw.type === 'DeleteEvent') {
    const kind = payload.ref_type
    if (kind !== 'repository' && kind !== 'branch' && kind !== 'tag') return { events: [], gaps: ['unsupported-action'] }
    const refName = kind === 'repository' ? undefined : safeSubject(payload.ref)
    return { events: [normalized({
      ...base, type: raw.type === 'CreateEvent' ? 'ref_created' : 'ref_deleted',
      resource: { kind, ref: refName }, subject: refName ?? repository.name,
    })], gaps: [] }
  }
  if (raw.type === 'ForkEvent') {
    const rawFork = object(payload.forkee)
    const fork = repositorySchema.parse({ name: text(rawFork.full_name), id: number(rawFork.id) })
    return { events: [normalized({
      ...base, type: 'fork', resource: { fork }, url: 'https://github.com/' + fork.name, subject: fork.name,
    })], gaps: [] }
  }
  if (raw.type === 'WatchEvent' && payload.action === 'started') {
    return { events: [normalized({ ...base, type: 'star', resource: {}, subject: repository.name })], gaps: [] }
  }
  return { events: [], gaps: ['unsupported-event'] }
}
