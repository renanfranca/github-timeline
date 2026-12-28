import { localDate, utcBounds } from '../../src/timeline/calendar'

import {
  periodOf,
  retentionMs,
  type Bounds,
  type PolledAcquisition,
  type PollState,
} from './acquisition'
import { array, type GitHubRest, nextPage } from './adapters/github-rest'
import { DayOutcomes } from './day-outcomes'
import type { DayRange } from './day-progress'
import { FeedItems, type EventsWindow } from './feed-items'
import { KnownEvents } from './known-events'

export type EventsWindowOptions = {
  previous?: PollState
  now?: number
  known?: KnownEvents
  bounds?: Bounds
  ranges?: DayRange[]
}

const mostPages = 3
const mostEvents = 300

class EventsCollector {
  private readonly outcomes: DayOutcomes
  private readonly items: FeedItems

  constructor(
    private readonly client: GitHubRest,
    private readonly window: EventsWindow,
  ) {
    const { bounds, ranges } = window
    const limitation = 'events-retention-limit'
    this.outcomes = new DayOutcomes({ source: 'rest-events', bounds, limitation, ranges })
    this.items = new FeedItems(client, window, this.outcomes)
  }

  async collect(
    previous: PollState | undefined,
    now: number,
  ): Promise<PolledAcquisition> {
    if (this.expired(now)) return this.finish(previous)
    if (previous && now < previous.nextPollAt) {
      this.outcomes.note(this.window.period, 'events-poll-deferred', true)
      return this.finish(previous)
    }
    await this.fetchPages()
    const nextPollAt = Math.max(previous?.nextPollAt ?? 0, this.client.pollUntil)
    return this.finish(nextPollAt ? { nextPollAt } : undefined)
  }

  private finish(state: PollState | undefined): PolledAcquisition {
    const { events, captures } = this.items
    return { ...this.outcomes.finish(events, captures), state }
  }

  private expired(now: number): boolean {
    const { bounds, period } = this.window
    const retention = now - retentionMs
    if (Date.parse(bounds.start) < retention) {
      const to = localDate(new Date(retention).toISOString())
      this.outcomes.note({ from: period.from, to }, 'events-missed-window')
    }
    return Date.parse(bounds.end) <= retention
  }

  private async fetchPages(): Promise<void> {
    try {
      const outcome = await this.readPages()
      if (outcome === 'missing-page') this.noteUnreached('events-failed', true)
      if (outcome === 'limited') this.noteUnreached('events-capacity-limit')
    } catch {
      this.noteUnreached('events-failed', true)
    }
  }

  private noteUnreached(reason: string, failed = false): void {
    const { from, to } = this.window.period
    this.outcomes.note({ from, to: this.items.oldest ?? to }, reason, failed)
  }

  private async readPages(): Promise<'limited' | 'missing-page' | undefined> {
    let count = 0
    let next: string | undefined = '/users/renanfranca/events/public?per_page=100'
    for (let page = 0; next && page < mostPages; page++) {
      const response = await this.client.request(next)
      const items = array(response.body)
      if (page > 0 && !items.length) return 'missing-page'
      for (const item of items) await this.items.process(item, response.capturedAt)
      count += items.length
      next = this.reachedStart() ? undefined : nextPage(response.headers, next)
    }
    return count >= mostEvents || next ? 'limited' : undefined
  }

  private reachedStart(): boolean {
    const { from } = this.window.period
    const { oldest = from } = this.items
    return oldest < from
  }
}

export async function acquireEventsWindow(
  client: GitHubRest,
  period: DayRange,
  options: EventsWindowOptions = {},
): Promise<PolledAcquisition> {
  const { bounds = utcBounds(period), known = new KnownEvents() } = options
  const { ranges = [periodOf(bounds)], previous, now = Date.now() } = options
  const window = { period, known, bounds, ranges }
  return new EventsCollector(client, window).collect(previous, now)
}

export async function acquireEvents(
  client: GitHubRest,
  period: DayRange,
  previous?: PollState,
  now = Date.now(),
): Promise<PolledAcquisition> {
  return acquireEventsWindow(client, period, { previous, now })
}
