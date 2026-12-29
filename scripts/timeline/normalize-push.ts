import type { TimelineEvent } from '../../src/timeline/events'

import { object, text, type JsonObject } from './adapters/github-rest'
import { commitFromDetail, commitFromRecord } from './commit-record'
import {
  normalized,
  safeSubject,
  type EventBase,
  type EventSource,
  type NormalizeContext,
  type NormalizedEvent,
} from './normalize-primitives'
import { comparePushCommits } from './push-comparison'
import { confirmedUnavailable } from './visibility'

type PushState = {
  id: string
  source: EventSource
  comparePush?: boolean
  accepted?: TimelineEvent
  suppressed: boolean
}
type InlineSource = Pick<EventBase, 'repository'> & Pick<PushState, 'source'>

async function inlineCommit(
  context: NormalizeContext,
  value: unknown,
  { repository, source }: InlineSource,
): Promise<TimelineEvent | undefined> {
  const raw = object(value)
  const complete = raw.author && object(raw.author).id && raw.commit
  return complete
    ? commitFromRecord(raw, repository, source, context.known)
    : commitFromDetail(context, repository, text(raw.sha), source)
}

function listOf(values: unknown): unknown[] {
  return Array.isArray(values) ? values : []
}

async function inlineCommits(
  context: NormalizeContext,
  values: unknown,
  origin: InlineSource,
): Promise<NormalizedEvent> {
  const events: TimelineEvent[] = []
  const gaps: string[] = []
  for (const value of listOf(values)) {
    try {
      const commit = await inlineCommit(context, value, origin)
      events.push(...(commit ? [commit] : []))
    } catch (error) {
      gaps.push(...(confirmedUnavailable(error) ? [] : ['commit-detail-unavailable']))
    }
  }
  return { events, gaps }
}

function pushedEvents(
  base: EventBase,
  payload: JsonObject,
  { suppressed, accepted }: PushState,
): TimelineEvent[] {
  const ref = safeSubject(payload.ref)
  const resource = {
    ref,
    before: payload.before ? text(payload.before) : undefined,
    head: payload.head ? text(payload.head) : undefined,
  }
  if (suppressed) return []
  return [accepted ?? normalized({ ...base, type: 'push', resource, subject: ref })]
}

export async function normalizePush(
  context: NormalizeContext,
  base: EventBase,
  payload: JsonObject,
  state: PushState,
): Promise<NormalizedEvent> {
  const { repository } = base
  const push = pushedEvents(base, payload, state)
  const { source, comparePush, id } = state
  const inline = await inlineCommits(context, payload.commits, { repository, source })
  const pending = comparePush && !context.known.completedPushes.has(id)
  const compared = pending
    ? await comparePushCommits(context, repository, payload)
    : { events: [], gaps: [] }
  return {
    events: [...push, ...inline.events, ...compared.events],
    gaps: [...inline.gaps, ...compared.gaps],
  }
}
