import { eligibleDay, shiftDay, utcBounds, type Period } from '../../src/timeline/calendar'
import { GitHubRest } from './adapters/github-rest'
import { SnapshotStore, type Snapshot } from './adapters/snapshot-store'
import { acquireEventsWindow } from './acquire-events'
import { acquireSearch } from './acquire-search'
import { dayMs, periodOf, type Acquisition, type Bounds, type CollectorState, type PollState, type RestSource } from './acquisition'
import { captureContext, repositoryHash, repositoryKey, type ContextSummary } from './context'
import { historyConfig, missingRanges, pendingSlice, type DayRange } from './day-progress'
import { KnownEvents, logicalHash } from './known-events'

export type { Acquisition, PollState, CollectorState } from './acquisition'
export { acquireSearch } from './acquire-search'
export { acquireEvents } from './acquire-events'

export type SynchronizeOptions = {
  state?: CollectorState
  now?: number
  config?: { enabled?: string; from?: string }
}

type LaneRequest = { source: RestSource; range: DayRange; bounds?: Bounds; forward?: boolean; ranges?: DayRange[] }
const sources: RestSource[] = ['rest-events', 'rest-search']

async function verifyAccount(client: GitHubRest): Promise<void> {
  const identity = await client.detail('/users/renanfranca')
  if (identity.login !== 'renanfranca' || identity.id !== 6011616 || identity.created_at !== '2013-11-22T16:03:44Z') {
    throw new Error('GitHub account identity mismatch')
  }
}

function knownFor(snapshot: Snapshot): KnownEvents {
  const known = new KnownEvents(snapshot.events, snapshot.manifest.collector.exclusions)
  for (const capture of snapshot.sources) {
    if (capture.source === 'rest-events' && capture.kind === 'original' && capture.record.type === 'PushEvent' && !capture.retryable) {
      known.completedPushes.add(capture.identity)
    }
  }
  return known
}

class Synchronizer {
  private snapshot: Snapshot
  private readonly initialIds: Set<string>
  private readonly consultedDays: DayRange[] = []
  private readonly through: string
  private failed = false
  private configError: string | undefined
  private poll: PollState | undefined
  private history = { enabled: false, from: null as string | null }

  constructor(private readonly store: SnapshotStore, private readonly client: GitHubRest, private readonly now: number, state: CollectorState) {
    this.snapshot = store.recover()
    this.initialIds = new Set(this.snapshot.events.map(event => event.id))
    this.through = eligibleDay(new Date(now).toISOString())
    this.poll = state.poll
  }

  async run(period: Period | 'recent', config: { enabled?: string; from?: string }) {
    const automatic = period === 'recent'
    if (automatic) await this.runAutomatic(config)
    else await this.runManual(period)
    const context = await this.captureInlineContext()
    return {
      snapshot: this.snapshot,
      failed: this.failed,
      configError: this.configError,
      context,
      archiveManual: automatic && this.history.enabled,
      state: { poll: this.poll, retryAt: this.client.retryAt || undefined, publicRetryAt: this.client.publicRetryAt || undefined },
    }
  }

  private async runAutomatic(config: { enabled?: string; from?: string }): Promise<void> {
    const anchor = this.snapshot.manifest.collector.recentFrom ?? this.through
    try { this.history = historyConfig(config.enabled, config.from, this.through) }
    catch (error) { this.configError = error instanceof Error ? error.message : 'Invalid history settings' }
    this.snapshot = this.store.update({
      recentFrom: anchor,
      window: this.configError ? undefined : { from: this.history.from, through: this.through },
      recentEligible: this.through,
      successful: false,
    })
    const latestDay = { from: this.through, to: this.through }
    const dailyRange = (source: RestSource) => this.through >= anchor && missingRanges(latestDay, this.snapshot.manifest.collector.settled[source]).length ? latestDay : undefined
    const recoveryRange = (source: RestSource) => pendingSlice({ from: anchor, to: shiftDay(this.through, -1) }, this.snapshot.manifest.collector.settled[source])
    const searchDay = dailyRange('rest-search')
    if (searchDay) await this.runLane({ source: 'rest-search', range: searchDay, forward: true })
    const eventsRanges = [recoveryRange('rest-events'), dailyRange('rest-events')].filter((range): range is DayRange => range !== undefined)
    if (eventsRanges.length) {
      const combined = { from: eventsRanges[0].from, to: eventsRanges[eventsRanges.length - 1].to }
      await this.runLane({ source: 'rest-events', range: combined, forward: true, ranges: eventsRanges })
    }
    const searchRecovery = recoveryRange('rest-search')
    if (searchRecovery) await this.runLane({ source: 'rest-search', range: searchRecovery, forward: true })
    await this.runHistoricalBackfill(anchor)
  }

  private async runHistoricalBackfill(anchor: string): Promise<void> {
    const forwardPending = sources.some(source => missingRanges({ from: anchor, to: this.through }, this.snapshot.manifest.collector.settled[source]).length > 0)
    if (this.failed || forwardPending || this.client.retryAt > this.now || !this.history.enabled || !this.history.from) return
    const range = pendingSlice({ from: this.history.from, to: shiftDay(anchor, -1) }, this.snapshot.manifest.collector.settled['rest-search'], true)
    if (!range) return
    const old = utcBounds({ kind: 'interval', ...range })
    if (Date.parse(old.end) <= this.now - 30 * dayMs) {
      this.snapshot = this.store.update({
        coverage: [{ source: 'rest-events', ...range, status: 'partial', reasons: ['events-missed-window', 'events-retention-limit'] }],
        settled: { 'rest-events': [range] },
        successful: false,
      })
    }
    await this.runLane({ source: 'rest-search', range })
  }

  private async runManual(period: Period): Promise<void> {
    const bounds = utcBounds(period)
    if (Date.parse(bounds.start) >= this.now) throw new Error('Acquisition interval is in the future')
    if (Date.parse(bounds.end) > this.now) bounds.end = new Date(this.now).toISOString()
    const { from, to } = periodOf(bounds)
    for (const source of sources) await this.runLane({ source, range: { from, to }, bounds })
  }

  private async runLane({ source, range, bounds = utcBounds({ kind: 'interval', ...range }), forward = false, ranges = [range] }: LaneRequest): Promise<void> {
    const selected: Period = { kind: 'interval', ...range }
    const known = knownFor(this.snapshot)
    let result: Acquisition
    try {
      await verifyAccount(this.client)
      if (source === 'rest-events') {
        const acquired = await acquireEventsWindow(this.client, selected, { previous: this.poll, now: this.now, known, bounds, ranges })
        this.poll = acquired.state
        result = acquired
      } else result = await acquireSearch(this.client, selected, known, bounds)
    } catch {
      result = { events: [], captures: [], failed: true, settled: [], coverage: ranges.map(({ from, to }) => ({ source, from, to, status: 'deferred', reasons: ['identity-or-acquisition-failed'] })) }
    }
    this.consultedDays.push(...result.settled)
    const updated = this.store.update({
      events: result.events,
      captures: result.captures,
      preserveExisting: true,
      coverage: result.coverage,
      settled: { [source]: result.settled },
      recentEligible: forward ? this.through : undefined,
      successful: !result.failed || result.events.length > 0 || result.settled.length > 0,
    })
    this.snapshot = updated
    this.failed ||= result.failed || updated.conflicts.length > 0
  }

  // Context capture never changes the synchronization outcome or blocks publication.
  private async captureInlineContext(): Promise<ContextSummary | undefined> {
    try {
      const pending = new Set(this.snapshot.manifest.context?.pending ?? [])
      const events = this.snapshot.events.filter(event => !this.initialIds.has(event.id) || pending.has(logicalHash(event.id)))
      const pendingRepositories = new Set(this.snapshot.manifest.context?.pendingRepositories ?? [])
      const repositories = [...new Map(this.snapshot.events
        .filter(event => this.consultedDays.some(range => event.localDate >= range.from && event.localDate <= range.to) ||
          pendingRepositories.has(repositoryHash(event.repository)))
        .map(event => [repositoryKey(event.repository), event.repository])).values()]
      const captured = await captureContext(this.store, this.snapshot, this.client, { events, repositories, recordPending: true, now: this.now })
      this.snapshot = captured.snapshot
      return captured.summary
    } catch {
      return undefined /* Context remains pending for a later synchronization or the backfill command. */
    }
  }
}

export async function synchronize(
  store: SnapshotStore, client: GitHubRest, period: Period | 'recent', options: SynchronizeOptions = {},
) {
  return new Synchronizer(store, client, options.now ?? Date.now(), options.state ?? {}).run(period, options.config ?? {})
}
