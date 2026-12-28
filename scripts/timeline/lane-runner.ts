import type { Bounds, PollState, RestSource } from './acquisition'
import { acquireLane } from './acquisition-lane'
import type { GitHubRest } from './adapters/github-rest'
import type { Snapshot, SnapshotStore, Update } from './adapters/snapshot-store'
import { missingRanges, pendingSlice, type DayRange } from './day-progress'

type LaneScope = { bounds?: Bounds; recentEligible?: string }

// Consults one source at a time and stores each result before the next one starts.
export class LaneRunner {
  readonly consulted = new Set<DayRange>()
  snapshot: Snapshot
  failed = false

  constructor(
    private readonly store: SnapshotStore,
    private readonly client: GitHubRest,
    private readonly now: number,
    public poll: PollState | undefined,
  ) {
    this.snapshot = store.recover()
  }

  missing(source: RestSource, range: DayRange): DayRange[] {
    return missingRanges(range, this.snapshot.manifest.collector.settled[source])
  }

  pending(source: RestSource, range: DayRange, newest: boolean): DayRange[] {
    const { settled } = this.snapshot.manifest.collector
    const slice = pendingSlice(range, settled[source], newest)
    return slice ? [slice] : []
  }

  record(update: Update): string[] {
    const updated = this.store.update(update)
    this.snapshot = updated
    return updated.conflicts
  }

  async run(
    source: RestSource,
    ranges: DayRange[],
    { bounds, recentEligible }: LaneScope = {},
  ): Promise<void> {
    if (!ranges.length) return
    const { client, now, poll } = this
    const lane = { source, ranges, bounds }
    const result = await acquireLane(client, lane, this.snapshot, { now, poll })
    const { events, captures, coverage, settled, failed, state } = result
    this.poll = state
    settled.forEach((range) => this.consulted.add(range))
    const conflicts = this.record({
      events,
      captures,
      preserveExisting: true,
      coverage,
      settled: { [source]: settled },
      recentEligible,
      successful: !failed || events.length > 0 || settled.length > 0,
    })
    this.failed ||= failed || conflicts.length > 0
  }
}
