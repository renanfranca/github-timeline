import { localDate } from '../../src/timeline/calendar'
import { eventSchema, logicalId, publicIdentity, subjectId, type TimelineEvent, type Source } from '../../src/timeline/events'
import { type GitHubRest, type JsonObject, object, text, number } from './adapters/github-rest'
import { publicRepository, repositoryFromApiUrl, verifiedLink, WithheldResource, confirmedUnavailable } from './visibility'

export function identity(value: unknown) {
  const raw = object(value)
  return publicIdentity.parse({ id: number(raw.id), login: raw.login })
}
export function authored(value: unknown) {
  const author = identity(value)
  if (author.id !== subjectId) throw new WithheldResource()
  return author
}

export function safeSubject(value: unknown): string {
  if (typeof value !== 'string' || value.length > 1000000) throw new WithheldResource()
  const subject = value.split(/\r?\n/, 1)[0].trim().slice(0, 1000)
  if (!subject || /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{12,}/.test(subject)) throw new WithheldResource()
  return subject
}

export function normalized(raw: Omit<TimelineEvent, 'id' | 'localDate'> & { id: string }): TimelineEvent {
  const event = eventSchema.parse({ ...raw, localDate: localDate(raw.timestamp) })
  return { ...event, id: logicalId(event) }
}

type SearchAction = 'pr_opened' | 'pr_merged' | 'issue_opened' | 'commit'
export async function normalizeSearch(client: GitHubRest, value: unknown, action: SearchAction): Promise<TimelineEvent> {
  const hit = object(value)
  const candidate = action === 'commit' ? object(hit.repository) : { full_name: repositoryFromApiUrl(hit.repository_url) }
  const repository = await publicRepository(client, { name: text(candidate.full_name), ...(candidate.id ? { id: number(candidate.id) } : {}) })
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
    url: verifiedLink(detail.html_url, repository), subject: safeSubject(detail.title),
  })
}

export async function commitFromDetail(client: GitHubRest, repository: TimelineEvent['repository'], sha: string, source: Source): Promise<TimelineEvent> {
  if (!/^[a-f0-9]{40,64}$/i.test(sha)) throw new WithheldResource()
  const detail: JsonObject = await client.detail('/repos/' + repository.name + '/commits/' + sha)
  if (text(detail.sha).toLowerCase() !== sha.toLowerCase()) throw new WithheldResource()
  const author = authored(detail.author)
  const commit = object(detail.commit)
  return normalized({
    id: 'commit:' + sha, type: 'commit', timestamp: text(object(commit.author).date),
    actor: author, author, relationship: 'author', repository, resource: { sha },
    sourceRefs: [{ source, id: 'commit:' + sha }], url: verifiedLink(detail.html_url, repository),
    subject: safeSubject(commit.message),
  })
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

export async function normalizeEvent(client: GitHubRest, value: unknown, source: EventSource): Promise<NormalizedEvent> {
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
  const repository = await publicRepository(client, { name: text(repo.name), ...(repo.id ? { id: number(repo.id) } : {}) })
  const timestamp = sourceTimestamp(raw.created_at)
  const id = eventId(raw.id)
  const payload = object(typeof raw.payload === 'string' ? JSON.parse(raw.payload) : raw.payload)
  const base = {
    id: 'event:' + id,
    timestamp, actor, relationship: 'actor' as const, repository,
    sourceRefs: [{ source, id }],
    url: 'https://github.com/' + repository.name,
  }
  if (raw.type === 'PushEvent') {
    const ref = safeSubject(payload.ref)
    const events = [normalized({
      ...base, type: 'push', resource: { ref, before: payload.before ? text(payload.before) : undefined, head: payload.head ? text(payload.head) : undefined },
      subject: ref,
    })]
    const gaps: string[] = []
    if (Array.isArray(payload.commits)) {
      for (const rawCommit of payload.commits) {
        try { events.push(await commitFromDetail(client, repository, text(object(rawCommit).sha), source)) }
        catch (error) {
          if (!confirmedUnavailable(error)) gaps.push('unverified-commit')
        }
      }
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
      resource: { number: resourceNumber }, subject: safeSubject(detail.title), url: verifiedLink(detail.html_url, repository),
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
      resource: { number: resourceNumber }, subject: safeSubject(detail.title), url: verifiedLink(detail.html_url, repository),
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
      subject: safeSubject(parent.title), url: verifiedLink(detail.html_url, repository),
    })], gaps: [] }
  }
  if (raw.type === 'ReleaseEvent') {
    const releaseId = number(object(payload.release).id)
    const detail = await client.detail(prefix + '/releases/' + releaseId)
    if (number(detail.id) !== releaseId || detail.draft === true) throw new WithheldResource()
    return { events: [normalized({
      ...base, type: 'release', resource: { id: releaseId, tag: detail.tag_name ? safeSubject(detail.tag_name) : undefined },
      subject: safeSubject(detail.name || detail.tag_name), url: verifiedLink(detail.html_url, repository),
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
