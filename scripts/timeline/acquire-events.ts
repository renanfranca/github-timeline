import { localDate, utcBounds, type Period } from '../../src/timeline/calendar'
import { subjectId, type TimelineEvent } from '../../src/timeline/events'
import { array, GitHubRest, nextPage, object } from './adapters/github-rest'
import type { Capture } from './adapters/source-store'
import { dayMs, inBounds, Outcomes, periodOf, recordKey, type Acquisition, type Bounds, type PollState } from './acquisition'
import type { DayRange } from './day-progress'
import { Evidence } from './evidence'
import { KnownEvents } from './known-events'
import { identity, normalizeEvent, sourceTimestamp } from './normalize'
import { confirmedUnavailable, explicitlyPrivate } from './visibility'

export type EventsWindowOptions = {
  previous?: PollState
  now?: number
  known?: KnownEvents
  bounds?: Bounds
  ranges?: DayRange[]
}

type ItemState = { affected: DayRange; relevant: boolean; timestamp?: string; projected: TimelineEvent[]; retryable: boolean; gaps: string[] }

type EventsWindow = { bounds: Bounds; ranges: DayRange[] }

class EventsCollector {
  private readonly events: TimelineEvent[] = []
  private readonly captures: Capture[] = []
  private readonly outcomes: Outcomes
  private readonly bounds: Bounds
  private readonly ranges: DayRange[]
  private oldest: string | undefined

  constructor(
    private readonly client: GitHubRest,
    private readonly period: Period,
    private readonly known: KnownEvents,
    window: EventsWindow,
  ) {
    this.bounds = window.bounds
    this.ranges = window.ranges
    this.outcomes = new Outcomes('rest-events', window.bounds, 'events-retention-limit', window.ranges)
  }

  async collect(previous: PollState | undefined, now: number): Promise<Acquisition & { state?: PollState }> {
    const retention = now - 30 * dayMs
    if (Date.parse(this.bounds.start) < retention) {
      this.outcomes.note({ from: this.period.from, to: localDate(new Date(retention).toISOString()) }, 'events-missed-window')
    }
    if (Date.parse(this.bounds.end) <= retention) return { ...this.outcomes.finish(this.events, this.captures), state: previous }
    if (previous && now < previous.nextPollAt) {
      this.outcomes.note(this.period, 'events-poll-deferred', true)
      return { ...this.outcomes.finish(this.events, this.captures), state: previous }
    }
    await this.fetchPages()
    const nextPollAt = Math.max(previous?.nextPollAt ?? 0, this.client.pollUntil)
    return { ...this.outcomes.finish(this.events, this.captures), state: nextPollAt ? { nextPollAt } : undefined }
  }

  private async fetchPages(): Promise<void> {
    let count = 0
    let next: string | undefined = '/users/renanfranca/events/public?per_page=100'
    try {
      for (let page = 0; next && page < 3; page++) {
        const response = await this.client.request(next)
        const items = array(response.body)
        if (page > 0 && !items.length) throw new Error('Missing Events page')
        for (const item of items) await this.processItem(item, response.capturedAt)
        count += items.length
        next = nextPage(response.headers, next)
        if (this.oldest && this.oldest < this.period.from) { next = undefined; break }
      }
      if ((count >= 300 || next) && (!this.oldest || this.oldest >= this.period.from)) {
        this.outcomes.note({ from: this.period.from, to: this.oldest ?? this.period.to }, 'events-capacity-limit')
      }
    } catch {
      this.outcomes.note({ from: this.period.from, to: this.oldest ?? this.period.to }, 'events-failed', true)
    }
  }

  private async processItem(item: unknown, capturedAt: string): Promise<void> {
    const evidence = new Evidence(this.client, capturedAt)
    const state: ItemState = { affected: this.period, relevant: false, projected: [], retryable: false, gaps: [] }
    this.known.suppressed = false
    try {
      await this.normalizeItem(item, evidence, state)
    } catch (error) {
      state.retryable = state.relevant || !confirmedUnavailable(error)
      state.gaps = ['unverified-resource']
      this.outcomes.note(state.affected, 'unverified-resource', state.retryable)
    } finally {
      this.captureItem(item, evidence, state)
    }
  }

  private async normalizeItem(item: unknown, evidence: Evidence, state: ItemState): Promise<void> {
    const raw = object(item)
    const timestamp = sourceTimestamp(raw.created_at)
    state.timestamp = timestamp
    const day = localDate(timestamp)
    if (!this.oldest || day < this.oldest) this.oldest = day
    if (!inBounds(timestamp, this.bounds) || !this.ranges.some(range => day >= range.from && day <= range.to)) return
    state.affected = { from: day, to: day }
    if (explicitlyPrivate(raw) || identity(raw.actor).id !== subjectId) return
    state.relevant = true
    const result = await normalizeEvent(this.client, item, 'rest-events', { known: this.known, comparePush: true, evidence })
    const selected = result.events.filter(event => Date.parse(event.timestamp) < Date.parse(this.bounds.end))
    state.projected = selected
    this.events.push(...selected)
    this.known.add(selected)
    state.gaps = result.gaps
    state.retryable = result.gaps.some(reason => reason.startsWith('unverified'))
    result.gaps.forEach(reason => this.outcomes.note(state.affected, reason, reason.startsWith('unverified')))
  }

  private captureItem(item: unknown, evidence: Evidence, state: ItemState): void {
    if (!state.relevant || !state.timestamp) return
    const key = recordKey(object(item).id)
    this.captures.push(...evidence.captures('rest-events', key, item, {
      timestamp: state.timestamp,
      events: state.projected,
      suppressed: this.known.suppressed,
      retryable: state.retryable,
      gaps: state.gaps,
    }))
  }
}

export async function acquireEventsWindow(
  client: GitHubRest, period: Period, options: EventsWindowOptions = {},
): Promise<Acquisition & { state?: PollState }> {
  const bounds = options.bounds ?? utcBounds(period)
  const ranges = options.ranges ?? [periodOf(bounds)]
  const known = options.known ?? new KnownEvents()
  return new EventsCollector(client, period, known, { bounds, ranges }).collect(options.previous, options.now ?? Date.now())
}

export async function acquireEvents(
  client: GitHubRest, period: Period, previous?: PollState, now = Date.now(),
): Promise<Acquisition & { state?: PollState }> {
  return acquireEventsWindow(client, period, { previous, now })
}
