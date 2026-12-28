import { subjectId, type TimelineEvent } from '../../src/timeline/events'

import { dayOf, inBounds, recordKey, type Bounds } from './acquisition'
import { type GitHubRest, object, type JsonObject } from './adapters/github-rest'
import type { Capture } from './adapters/source-store'
import type { DayOutcomes } from './day-outcomes'
import { earlierDay, type DayRange } from './day-progress'
import { Evidence, type Observation } from './evidence'
import type { KnownEvents } from './known-events'
import { identity, normalizeEvent, sourceTimestamp } from './normalize'
import { explicitlyPrivate } from './visibility'

export type EventsWindow = {
  period: DayRange
  known: KnownEvents
  bounds: Bounds
  ranges: DayRange[]
}
type FeedItem = { raw: JsonObject; timestamp: string; day: DayRange }

function unverified(reason: string): boolean {
  return reason.startsWith('unverified')
}

function isOwn({ raw }: FeedItem): boolean {
  return !explicitlyPrivate(raw) && identity(raw.actor).id === subjectId
}

export class FeedItems {
  readonly events: TimelineEvent[] = []
  readonly captures: Capture[] = []
  oldest: string | undefined

  constructor(
    private readonly client: GitHubRest,
    private readonly window: EventsWindow,
    private readonly outcomes: DayOutcomes,
  ) {}

  async process(value: unknown, capturedAt: string): Promise<void> {
    const { known, period } = this.window
    known.suppressed = false
    const item = this.outcomes.attempt(period, () => this.read(value))
    if (!item || !this.selected(item)) return
    if (!this.outcomes.attempt(item.day, () => isOwn(item))) return
    const { raw, timestamp } = item
    const evidence = new Evidence(this.client, capturedAt)
    const outcome = await this.normalize(item, evidence)
    const observation = { ...outcome, timestamp, suppressed: known.suppressed }
    const key = recordKey(raw.id)
    this.captures.push(...evidence.captures('rest-events', key, raw, observation))
  }

  private read(value: unknown): FeedItem {
    const raw = object(value)
    const timestamp = sourceTimestamp(raw.created_at)
    const day = dayOf(timestamp)
    this.oldest = earlierDay(day.from, this.oldest ?? day.from)
    return { raw, timestamp, day }
  }

  private selected({ timestamp, day }: FeedItem): boolean {
    const { bounds, ranges } = this.window
    return (
      inBounds(timestamp, bounds) &&
      ranges.some((range) => day.from >= range.from && day.from <= range.to)
    )
  }

  private async normalize(
    { raw, day }: FeedItem,
    evidence: Evidence,
  ): Promise<Pick<Observation, 'events' | 'gaps' | 'retryable'>> {
    const { known, bounds } = this.window
    try {
      const options = { known, comparePush: true, evidence }
      const result = await normalizeEvent(this.client, raw, 'rest-events', options)
      const end = Date.parse(bounds.end)
      const events = result.events.filter((event) => Date.parse(event.timestamp) < end)
      this.events.push(...events)
      known.add(events)
      const { gaps } = result
      gaps.forEach((reason) => this.outcomes.note(day, reason, unverified(reason)))
      return { events, gaps, retryable: gaps.some(unverified) }
    } catch {
      const reason = 'unverified-resource'
      this.outcomes.note(day, reason, true)
      return { events: [], gaps: [reason], retryable: true }
    }
  }
}
