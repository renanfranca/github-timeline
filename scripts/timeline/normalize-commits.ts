import { subjectId, type Source, type TimelineEvent } from '../../src/timeline/events'
import { array, nextPage, object, text, type JsonObject } from './adapters/github-rest'
import type { KnownEvents } from './known-events'
import {
  authored, identity, normalized, safeSubject, sourceLink, sourceTimestamp,
  type EventBase, type EventSource, type NormalizeContext, type NormalizedEvent,
} from './normalize-primitives'
import { confirmedUnavailable, WithheldResource } from './visibility'

export type PushState = {
  id: string
  source: EventSource
  comparePush: boolean
  accepted?: TimelineEvent
  suppressed: boolean
}

type ComparisonState = {
  repository: TimelineEvent['repository']
  events: TimelineEvent[]
  gaps: Set<string>
  seen: Set<string>
  expected: number
}

const usableSha = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{40,64}$/i.test(value) && !/^0+$/.test(value)

export function commitFromRecord(detail: JsonObject, repository: TimelineEvent['repository'], source: Source, known: KnownEvents): TimelineEvent | undefined {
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

export async function commitFromDetail(context: NormalizeContext, repository: TimelineEvent['repository'], sha: string, source: Source): Promise<TimelineEvent | undefined> {
  if (!/^[a-f0-9]{40,64}$/i.test(sha)) throw new WithheldResource()
  const candidate = { repository, type: 'commit' as const, resourceKey: sha.toLowerCase(), ref: { source, id: 'commit:' + sha }, authorId: subjectId }
  if (context.known.excluded(candidate)) return
  const accepted = context.known.find(candidate)
  if (accepted) return accepted
  const detail = await context.evidence.detail('/repos/' + repository.name + '/commits/' + sha)
  if (text(detail.sha).toLowerCase() !== sha.toLowerCase()) throw new WithheldResource()
  return commitFromRecord(detail, repository, source, context.known)
}

function processComparisonCommit(value: unknown, state: ComparisonState, known: KnownEvents): void {
  try {
    const detail = object(value)
    const sha = text(detail.sha).toLowerCase()
    if (!usableSha(sha) || state.seen.has(sha)) { state.gaps.add('push-compare-invalid-commit'); return }
    state.seen.add(sha)
    if (!detail.author) { state.gaps.add('push-compare-unattributed'); return }
    if (identity(detail.author).id !== subjectId) return
    const event = commitFromRecord(detail, state.repository, 'rest-events', known)
    if (event) state.events.push(event)
  } catch { state.gaps.add('push-compare-invalid-commit') }
}

async function readComparisonPage(context: NormalizeContext, url: string, state: ComparisonState): Promise<string | undefined> {
  const response = await context.client.request(url, true)
  const result = object(response.body)
  context.evidence.comparison(url, result, response.capturedAt)
  if (typeof result.total_commits !== 'number' || !Number.isSafeInteger(result.total_commits) || result.total_commits < 0) {
    throw new Error('Invalid comparison count')
  }
  state.expected = Math.max(state.expected, result.total_commits)
  if (result.status !== 'ahead') state.gaps.add('push-compare-diverged')
  for (const value of array(result.commits)) processComparisonCommit(value, state, context.known)
  return nextPage(response.headers, url)
}

function finalizeComparison(state: ComparisonState, head: string, next: string | undefined): void {
  if (state.expected > 300 && state.seen.size >= 300) state.gaps.add('push-compare-capacity-limit')
  else if (next || state.seen.size !== state.expected || state.expected > 0 && !state.seen.has(head.toLowerCase())) {
    state.gaps.add('unverified-commit-comparison')
  }
}

export async function comparePushCommits(context: NormalizeContext, repository: TimelineEvent['repository'], payload: JsonObject): Promise<NormalizedEvent> {
  const before = payload.before
  const head = payload.head
  if (!usableSha(before) || !usableSha(head) || before === head) return { events: [], gaps: ['push-compare-unavailable'] }
  const state: ComparisonState = { repository, events: [], gaps: new Set<string>(), seen: new Set<string>(), expected: 0 }
  try {
    let next: string | undefined = '/repos/' + repository.name + '/compare/' + before + '...' + head + '?per_page=100'
    for (let page = 0; next && page < 3; page++) next = await readComparisonPage(context, next, state)
    finalizeComparison(state, head, next)
  } catch (error) {
    state.gaps.add(confirmedUnavailable(error) ? 'push-compare-unavailable' : 'unverified-commit-comparison')
  }
  return { events: state.events, gaps: [...state.gaps] }
}

async function normalizeInlineCommits(context: NormalizeContext, repository: TimelineEvent['repository'], rawCommits: unknown, source: EventSource): Promise<NormalizedEvent> {
  const events: TimelineEvent[] = []
  const gaps: string[] = []
  if (!Array.isArray(rawCommits)) return { events, gaps }
  for (const rawCommit of rawCommits) {
    try {
      const rawChild = object(rawCommit)
      const commit = rawChild.author && object(rawChild.author).id && rawChild.commit
        ? commitFromRecord(rawChild, repository, source, context.known)
        : await commitFromDetail(context, repository, text(rawChild.sha), source)
      if (commit) events.push(commit)
    } catch (error) {
      if (!confirmedUnavailable(error)) gaps.push('commit-detail-unavailable')
    }
  }
  return { events, gaps }
}

export async function normalizePush(context: NormalizeContext, base: EventBase, payload: JsonObject, pushState: PushState): Promise<NormalizedEvent> {
  const ref = safeSubject(payload.ref)
  const resource = {
    ref,
    before: payload.before ? text(payload.before) : undefined,
    head: payload.head ? text(payload.head) : undefined,
  }
  const events = pushState.suppressed ? [] : [pushState.accepted ?? normalized({ ...base, type: 'push', resource, subject: ref })]
  const inline = await normalizeInlineCommits(context, base.repository, payload.commits, pushState.source)
  events.push(...inline.events)
  const gaps = [...inline.gaps]
  if (pushState.comparePush && !context.known.completedPushes.has(pushState.id)) {
    const compared = await comparePushCommits(context, base.repository, payload)
    events.push(...compared.events)
    gaps.push(...compared.gaps)
  }
  return { events, gaps }
}
