import {
  eligibleDay,
  shiftDay,
  utcBounds,
  type Period,
} from '../../src/timeline/calendar'

import { periodOf, type CollectorState, type RestSource } from './acquisition'
import type { GitHubRest } from './adapters/github-rest'
import type { Snapshot, SnapshotStore } from './adapters/snapshot-store'
import type { ContextSummary } from './context-outcomes'
import { historyConfig, type DayRange } from './day-progress'
import { captureInlineContext } from './inline-context'
import { LaneRunner } from './lane-runner'

export type { Acquisition, PollState, CollectorState } from './acquisition'
export { acquireSearch } from './acquire-search'
export { acquireEvents } from './acquire-events'

type HistorySettings = { enabled?: string; from?: string }
export type SynchronizeOptions = {
  state?: CollectorState
  now?: number
  config?: HistorySettings
}
export type Synchronization = {
  snapshot: Snapshot
  failed: boolean
  configError: string | undefined
  context: ContextSummary | undefined
  archiveManual: boolean
  state: CollectorState
}

const sources: RestSource[] = ['rest-events', 'rest-search']

class Synchronizer {
  private readonly initialIds: Set<string>
  private readonly through: string
  private configError: string | undefined
  private history: ReturnType<typeof historyConfig> | undefined

  constructor(
    private readonly lanes: LaneRunner,
    private readonly client: GitHubRest,
    private readonly now: number,
  ) {
    this.initialIds = new Set(lanes.snapshot.events.map((event) => event.id))
    this.through = eligibleDay(new Date(now).toISOString())
  }

  async run(
    store: SnapshotStore,
    period: Period | 'recent',
    config: HistorySettings,
  ): Promise<Synchronization> {
    if (period === 'recent') await this.runAutomatic(config)
    else await this.runManual(period)
    const { failed } = this.lanes
    return {
      ...(await this.consultContext(store)),
      failed,
      configError: this.configError,
      archiveManual: this.history?.enabled ?? false,
      state: this.nextState(),
    }
  }

  private async consultContext(
    store: SnapshotStore,
  ): Promise<Pick<Synchronization, 'snapshot' | 'context'>> {
    const { lanes, client, now, initialIds } = this
    const { snapshot, consulted } = lanes
    const consultation = { now, initialIds, consulted }
    const captured = await captureInlineContext(store, snapshot, client, consultation)
    if (!captured) return { snapshot, context: undefined }
    return { snapshot: captured.snapshot, context: captured.summary }
  }

  private nextState(): CollectorState {
    const { lanes, client } = this
    const retryAt = client.retryAt || undefined
    const publicRetryAt = client.publicRetryAt || undefined
    return { poll: lanes.poll, retryAt, publicRetryAt }
  }

  private readHistory({ enabled, from }: HistorySettings): void {
    try {
      this.history = historyConfig(enabled, from, this.through)
    } catch (error) {
      this.configError = (error as Error).message
    }
  }

  private async runAutomatic(config: HistorySettings): Promise<void> {
    const { through, lanes } = this
    const anchor = lanes.snapshot.manifest.collector.recentFrom ?? through
    this.readHistory(config)
    lanes.record({
      recentFrom: anchor,
      window: this.history && { from: this.history.from, through },
      recentEligible: through,
      successful: false,
    })
    await this.runForward(anchor)
    await this.runHistoricalBackfill(anchor)
  }

  private async runForward(anchor: string): Promise<void> {
    const { lanes, through } = this
    const scope = { recentEligible: through }
    const latest = { from: through, to: through }
    const earlier = { from: anchor, to: shiftDay(through, -1) }
    const latestDay = (source: RestSource): DayRange[] =>
      through >= anchor ? lanes.missing(source, latest) : []
    await lanes.run('rest-search', latestDay('rest-search'), scope)
    const recovery = lanes.pending('rest-events', earlier, false)
    await lanes.run('rest-events', [...recovery, ...latestDay('rest-events')], scope)
    await lanes.run('rest-search', lanes.pending('rest-search', earlier, false), scope)
  }

  private historyFrom(): string | null | undefined {
    return this.history?.enabled ? this.history.from : undefined
  }

  private readyForHistory(anchor: string): boolean {
    const { lanes, client, now } = this
    const forward = { from: anchor, to: this.through }
    const pending = sources.flatMap((source) => lanes.missing(source, forward))
    return !lanes.failed && !pending.length && client.retryAt <= now
  }

  private async runHistoricalBackfill(anchor: string): Promise<void> {
    const from = this.historyFrom()
    if (!from || !this.readyForHistory(anchor)) return
    const history = { from, to: shiftDay(anchor, -1) }
    const ranges = this.lanes.pending('rest-search', history, true)
    ranges.forEach((range) => this.lanes.settleExpiredFeed(range))
    await this.lanes.run('rest-search', ranges)
  }

  private async runManual(period: Period): Promise<void> {
    const { start, end } = utcBounds(period)
    if (Date.parse(start) >= this.now) {
      throw new Error('Acquisition interval is in the future')
    }
    const last = Math.min(Date.parse(end), this.now)
    const bounds = { start, end: new Date(last).toISOString() }
    const { from, to } = periodOf(bounds)
    const ranges = [{ from, to }]
    for (const source of sources) await this.lanes.run(source, ranges, { bounds })
  }
}

export async function synchronize(
  store: SnapshotStore,
  client: GitHubRest,
  period: Period | 'recent',
  options: SynchronizeOptions = {},
): Promise<Synchronization> {
  const { now = Date.now(), state, config = {} } = options
  const lanes = new LaneRunner(store, client, now, state?.poll)
  return new Synchronizer(lanes, client, now).run(store, period, config)
}
