import { localDate } from '../../src/timeline/calendar'
import { eventSchema, logicalId, publicIdentity, subjectId, type TimelineEvent, type Source, type EventType, repositorySchema } from '../../src/timeline/events'
import { type GitHubRest, type JsonObject, object, text, number, array, nextPage } from './adapters/github-rest'
import { publicRepository, repositoryFromApiUrl, verifiedLink, WithheldResource, confirmedUnavailable } from './visibility'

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
  if (fallback && (value == null || typeof value === 'string' && !value.trim())) return fallback
  if (typeof value !== 'string' || value.length > 1000000) throw new WithheldResource()
  const subject = value.split(/\r?\n/, 1)[0].trim().slice(0, 1000)
  if (!subject && fallback) return fallback
  if (!subject || /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{12,}/.test(subject)) throw new WithheldResource()
  return subject
}

export function normalized(raw: Omit<TimelineEvent, 'id' | 'localDate'> & { id: string }): TimelineEvent {
  const event = eventSchema.parse({ ...raw, localDate: localDate(raw.timestamp) })
  return { ...event, id: logicalId(event) }
}

type SearchAction = 'pr_opened' | 'pr_merged' | 'issue_opened' | 'commit'
export async function normalizeSearch(client: GitHubRest, value: unknown, action: SearchAction, known = new KnownEvents()): Promise<TimelineEvent | undefined> {
  const hit = object(value)
  const candidate = action === 'commit' ? object(hit.repository) : { full_name: repositoryFromApiUrl(hit.repository_url) }
  const repoIdentity = repositorySchema.parse({ name: text(candidate.full_name), ...(candidate.id ? { id: number(candidate.id) } : {}) })
  const key = action === 'commit' ? text(hit.sha).toLowerCase() : String(number(hit.number))
  const candidateAuthor = action === 'commit' ? hit.author : hit.user
  const actionTime = action === 'commit' ? object(object(hit.commit ?? {}).author ?? {}).date : action === 'pr_merged' ? object(hit.pull_request ?? {}).merged_at : hit.created_at
  const identityCandidate = {
    repository: repoIdentity, type: action, resourceKey: key,
    ref: { source: 'rest-search' as const, id: action + ':' + key },
    authorId: candidateAuthor ? number(object(candidateAuthor).id) : undefined,
    timestamp: typeof actionTime === 'string' ? actionTime : undefined,
  }
  if (known.excluded(identityCandidate)) return
  const accepted = known.find(identityCandidate)
  if (accepted) return accepted
  const repository = await publicRepository(client, repoIdentity)
  if (known.excluded({ ...identityCandidate, repository })) return
  const resolved = known.find({ ...identityCandidate, repository })
  if (resolved) return resolved
  const prefix = '/repos/' + repository.name
  if (action === 'commit') {
    return commitFromDetail(client, repository, text(hit.sha), 'rest-search')
  }
  const resourceNumber = number(hit.number)
  const detail = await client.detail(prefix + (action === 'issue_opened' ? '/issues/' : '/pulls/') + resourceNumber)
  if (number(detail.number) !== resourceNumber || action === 'issue_opened' && detail.pull_request) throw new WithheldResource()
  const author = authored(detail.user)
  const actor = action === 'pr_merged' ? identity(detail.merged_by) : author
  const timestamp = text(action === 'pr_merged' ? detail.merged_at : detail.created_at)
  return normalized({
    id: 'search:' + action + ':' + resourceNumber, type: action, timestamp, actor, author,
    relationship: actor.id === subjectId ? 'actor' : 'accepted_pr',
    repository, resource: { number: resourceNumber },
    sourceRefs: [{ source: 'rest-search', id: action + ':' + resourceNumber }],
    url: verifiedLink(detail.html_url, repository), subject: safeSubject(detail.title, (action === 'issue_opened' ? 'Issue #' : 'PR #') + resourceNumber),
  })
}

export async function commitFromDetail(client: GitHubRest, repository: TimelineEvent['repository'], sha: string, source: Source, known = new KnownEvents()): Promise<TimelineEvent | undefined> {
  if (!/^[a-f0-9]{40,64}$/i.test(sha)) throw new WithheldResource()
  const candidate = { repository, type: 'commit' as const, resourceKey: sha.toLowerCase(), ref: { source, id: 'commit:' + sha }, authorId: subjectId }
  if (known.excluded(candidate)) return
  const accepted = known.find(candidate)
  if (accepted) return accepted
  repository = await publicRepository(client, repository)
  if (known.excluded({ ...candidate, repository })) return
  const resolved = known.find({ ...candidate, repository })
  if (resolved) return resolved
  const detail: JsonObject = await client.detail('/repos/' + repository.name + '/commits/' + sha)
  if (text(detail.sha).toLowerCase() !== sha.toLowerCase()) throw new WithheldResource()
  const author = authored(detail.author)
  const commit = object(detail.commit)
  return normalized({
    id: 'commit:' + sha, type: 'commit', timestamp: text(object(commit.author).date),
    actor: author, author, relationship: 'author', repository, resource: { sha },
    sourceRefs: [{ source, id: 'commit:' + sha }], url: verifiedLink(detail.html_url, repository),
    subject: safeSubject(commit.message, 'Commit ' + sha),
  })
}

async function comparePushCommits(client: GitHubRest, repository: TimelineEvent['repository'], payload: JsonObject, known: KnownEvents): Promise<NormalizedEvent> {
  const before = payload.before
  const head = payload.head
  const usable = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{40,64}$/i.test(value) && !/^0+$/.test(value)
  if (!usable(before) || !usable(head) || before === head) return { events: [], gaps: ['push-compare-unavailable'] }
  const events: TimelineEvent[] = []
  const gaps = new Set<string>()
  const seen = new Set<string>()
  try {
    repository = await publicRepository(client, repository)
    let next: string | undefined = '/repos/' + repository.name + '/compare/' + before + '...' + head + '?per_page=100'
    let expected = 0
    for (let page = 0; next && page < 3; page++) {
      const response = await client.request(next)
      const result = object(response.body)
      if (typeof result.total_commits !== 'number' || !Number.isSafeInteger(result.total_commits) || result.total_commits < 0) throw new Error('Invalid comparison count')
      expected = Math.max(expected, result.total_commits)
      if (result.status !== 'ahead') gaps.add('push-compare-diverged')
      for (const value of array(result.commits)) {
        const detail = object(value)
        const sha = text(detail.sha).toLowerCase()
        if (!usable(sha) || seen.has(sha)) throw new Error('Invalid or duplicated comparison commit')
        seen.add(sha)
        if (!detail.author) { gaps.add('push-compare-unattributed'); continue }
        const author = identity(detail.author)
        if (author.id !== subjectId) continue
        const candidate = { repository, type: 'commit' as const, resourceKey: sha, ref: { source: 'rest-events' as const, id: 'commit:' + sha }, authorId: subjectId }
        if (known.excluded(candidate)) continue
        const accepted = known.find(candidate)
        if (accepted) { events.push(accepted); continue }
        const commit = object(detail.commit)
        events.push(normalized({
          id: 'commit:' + sha, type: 'commit', timestamp: text(object(commit.author).date),
          actor: author, author, relationship: 'author', repository, resource: { sha },
          sourceRefs: [candidate.ref], url: verifiedLink(detail.html_url, repository),
          subject: safeSubject(commit.message, 'Commit ' + sha),
        }))
      }
      next = nextPage(response.headers)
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
  const timestamp = text(value)
  return timestamp.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?) UTC$/, '$1T$2Z')
}

export async function normalizeEvent(client: GitHubRest, value: unknown, source: EventSource, known = new KnownEvents(), comparePush = false): Promise<NormalizedEvent> {
  const raw = object(value)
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
  const payload = object(typeof raw.payload === 'string' ? JSON.parse(raw.payload) : raw.payload)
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
  const candidate = type ? {
    repository: repoIdentity, type, resourceKey: key, ref: { source, id }, actorId: actor.id, timestamp,
  } : undefined
  const excluded = candidate ? known.excluded(candidate) : false
  if (excluded && type !== 'push') return { events: [], gaps: [] }
  let accepted = candidate ? known.find(candidate) : undefined
  if (accepted && type !== 'push') return { events: [accepted], gaps: [] }
  const repository = accepted?.repository ?? (excluded ? repoIdentity : await publicRepository(client, repoIdentity))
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
          const commit = await commitFromDetail(client, accepted || suppressed ? repoIdentity : repository, text(object(rawCommit).sha), source, known)
          if (commit) events.push(commit)
        }
        catch (error) {
          if (!confirmedUnavailable(error)) gaps.push('unverified-commit')
        }
      }
    }
    if (comparePush && (!accepted || accepted.localDate === localDate(timestamp))) {
      const compared = await comparePushCommits(client, repository, payload, known)
      events.push(...compared.events)
      gaps.push(...compared.gaps)
    }
    return { events, gaps }
  }
  if (raw.type === 'PullRequestEvent') {
    const resourceNumber = number(payload.number ?? object(payload.pull_request).number)
    const detail = await client.detail('/repos/' + repository.name + '/pulls/' + resourceNumber)
    if (number(detail.number) !== resourceNumber) throw new WithheldResource()
    const author = identity(detail.user)
    const action = payload.action
    const sourcePr = object(payload.pull_request)
    let type: 'pr_opened' | 'pr_merged' | 'pr_closed' | 'pr_reopened'
    let actionTime = timestamp
    let actionActor = actor
    if (action === 'opened') {
      type = 'pr_opened'
      if (author.id !== actor.id) throw new WithheldResource()
      actionTime = text(detail.created_at)
    } else if (action === 'reopened') {
      type = 'pr_reopened'
    } else if (action === 'closed') {
      if (sourcePr.merged === true || (detail.merged_at && detail.merged_at === timestamp)) {
        type = 'pr_merged'
        actionTime = text(detail.merged_at)
        actionActor = identity(detail.merged_by)
        if (actionActor.id !== subjectId && author.id !== subjectId) throw new WithheldResource()
      } else if (sourcePr.merged === false || detail.merged_at === null) {
        type = 'pr_closed'
      } else {
        return { events: [], gaps: ['unverified-pr-transition'] }
      }
    } else {
      return { events: [], gaps: ['unsupported-action'] }
    }
    return { events: [normalized({
      ...base, type, actor: actionActor, author, timestamp: actionTime,
      relationship: actionActor.id === subjectId ? 'actor' : 'accepted_pr',
      resource: { number: resourceNumber }, subject: safeSubject(detail.title, 'PR #' + resourceNumber), url: verifiedLink(detail.html_url, repository),
    })], gaps: [] }
  }
  const prefix = '/repos/' + repository.name
  if (raw.type === 'IssuesEvent') {
    const actions = { opened: 'issue_opened', closed: 'issue_closed', reopened: 'issue_reopened' } as const
    const type = actions[payload.action as keyof typeof actions]
    if (!type) return { events: [], gaps: ['unsupported-action'] }
    const resourceNumber = number(object(payload.issue).number)
    const detail = await client.detail(prefix + '/issues/' + resourceNumber)
    if (number(detail.number) !== resourceNumber || detail.pull_request) throw new WithheldResource()
    if (type === 'issue_opened' && authored(detail.user).id !== actor.id) throw new WithheldResource()
    return { events: [normalized({
      ...base, type, timestamp: type === 'issue_opened' ? text(detail.created_at) : timestamp,
      resource: { number: resourceNumber }, subject: safeSubject(detail.title, 'Issue #' + resourceNumber), url: verifiedLink(detail.html_url, repository),
    })], gaps: [] }
  }
  if (raw.type === 'PullRequestReviewEvent' || raw.type === 'PullRequestReviewCommentEvent' || raw.type === 'IssueCommentEvent') {
    const review = raw.type === 'PullRequestReviewEvent'
    const issue = raw.type === 'IssueCommentEvent'
    if (payload.action !== (review ? 'submitted' : 'created')) return { events: [], gaps: ['unsupported-action'] }
    const resourceNumber = number(object(issue ? payload.issue : payload.pull_request).number)
    const resourceId = number(object(review ? payload.review : payload.comment).id)
    const parent = await client.detail(prefix + (issue ? '/issues/' : '/pulls/') + resourceNumber)
    if (number(parent.number) !== resourceNumber) throw new WithheldResource()
    const resourcePath = review ? '/pulls/' + resourceNumber + '/reviews/' : issue ? '/issues/comments/' : '/pulls/comments/'
    const detail = await client.detail(prefix + resourcePath + resourceId)
    if (number(detail.id) !== resourceId || authored(detail.user).id !== actor.id) throw new WithheldResource()
    return { events: [normalized({
      ...base, type: review ? 'review' : issue ? 'issue_comment' : 'review_comment',
      timestamp: text(review ? detail.submitted_at : detail.created_at),
      resource: { number: resourceNumber, id: resourceId, ...(review && detail.state ? { outcome: text(detail.state) } : {}) },
      subject: safeSubject(parent.title, (issue ? 'Issue #' : 'PR #') + resourceNumber), url: verifiedLink(detail.html_url, repository),
    })], gaps: [] }
  }
  if (raw.type === 'ReleaseEvent') {
    const releaseId = number(object(payload.release).id)
    const detail = await client.detail(prefix + '/releases/' + releaseId)
    if (number(detail.id) !== releaseId || detail.draft === true) throw new WithheldResource()
    return { events: [normalized({
      ...base, type: 'release', resource: { id: releaseId, tag: detail.tag_name ? safeSubject(detail.tag_name) : undefined },
      subject: safeSubject(detail.name || detail.tag_name, 'Release #' + releaseId), url: verifiedLink(detail.html_url, repository),
    })], gaps: [] }
  }
  if (raw.type === 'CreateEvent' || raw.type === 'DeleteEvent') {
    const kind = payload.ref_type
    if (kind !== 'repository' && kind !== 'branch' && kind !== 'tag') return { events: [], gaps: ['unsupported-action'] }
    const refName = kind === 'repository' ? undefined : safeSubject(payload.ref)
    if (raw.type === 'CreateEvent' && refName) {
      const gitRef = (kind === 'branch' ? 'heads/' : 'tags/') + refName
      const detail = await client.detail(prefix + '/git/ref/' + gitRef.split('/').map(encodeURIComponent).join('/'))
      if (detail.ref !== 'refs/' + gitRef) throw new WithheldResource()
    }
    return { events: [normalized({
      ...base, type: raw.type === 'CreateEvent' ? 'ref_created' : 'ref_deleted',
      resource: { kind, ref: refName }, subject: refName ?? repository.name,
    })], gaps: [] }
  }
  if (raw.type === 'ForkEvent') {
    const rawFork = object(payload.forkee)
    const fork = await publicRepository(client, { name: text(rawFork.full_name), id: number(rawFork.id) })
    return { events: [normalized({
      ...base, type: 'fork', resource: { fork }, url: 'https://github.com/' + fork.name, subject: fork.name,
    })], gaps: [] }
  }
  if (raw.type === 'WatchEvent' && payload.action === 'started') {
    return { events: [normalized({ ...base, type: 'star', resource: {}, subject: repository.name })], gaps: [] }
  }
  return { events: [], gaps: ['unsupported-event'] }
}
