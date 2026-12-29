import type { TimelineEvent } from '../../src/timeline/events'

import type { Snapshot } from './adapters/snapshot-store'
import type { Capture, StoredCapture } from './adapters/source-store'
import { associationsOf, resourceHashes } from './analysis-keys'
import type { DayRange } from './day-progress'
import { exclusionHashes } from './known-events'

type Provenance = Omit<Capture, 'record' | 'events'> & { logicalIds: string[] }
type ExportedRecord = {
  digest: string
  record: Capture['record']
  provenance: Provenance[]
}
export type ExportedEvidence = DayRange & {
  events: TimelineEvent[]
  records: ExportedRecord[]
}

// Decides which stored records may tell something about a removed action.
class RemovalGuard {
  private readonly exclusions: Set<string>
  private readonly analysis: Set<string>

  constructor({ collector, analysisExclusions }: Snapshot['manifest']) {
    this.exclusions = new Set(collector.exclusions)
    this.analysis = new Set(analysisExclusions)
  }

  denies(capture: StoredCapture): boolean {
    const { repositories, resources } = associationsOf(capture)
    const keys = [...resources, ...capture.events.flatMap(resourceHashes)]
    return (
      capture.suppressed === true ||
      this.isRemoved(keys) ||
      this.describesRemoved(capture.events) ||
      this.isAmbiguous(capture, repositories)
    )
  }

  private isRemoved(keys: string[]): boolean {
    return keys.some((key) => this.analysis.has(key))
  }

  private describesRemoved(events: TimelineEvent[]): boolean {
    return events.flatMap(exclusionHashes).some((key) => this.exclusions.has(key))
  }

  // An unresolved payload may describe a removed action without a stable association.
  // Exclude ambiguous payloads when removals exist; raw objects stay in the acervo.
  private isAmbiguous(
    { events, retryable }: StoredCapture,
    repositories: string[],
  ): boolean {
    if (!this.exclusions.size || (events.length && !retryable)) return false
    const comparable = repositories.length && this.analysis.size
    return !comparable || this.isRemoved(repositories)
  }
}

function overlaps(range: DayRange, period: DayRange): boolean {
  return range.from <= period.to && range.to >= period.from
}

const dayRange = (day: string): DayRange => ({ from: day, to: day })

function isSelected(capture: StoredCapture, period: DayRange): boolean {
  const { actionRange, dateUnknown, day, events } = capture
  const own = actionRange ?? (dateUnknown ? undefined : dayRange(day))
  return (
    (own !== undefined && overlaps(own, period)) ||
    events.some((event) => overlaps(dayRange(event.localDate), period))
  )
}

export function exportEvidence(
  { manifest, events, sources }: Snapshot,
  { from, to }: DayRange,
): ExportedEvidence {
  const period = { from, to }
  const guard = new RemovalGuard(manifest)
  const denied = new Set(
    sources.filter((item) => guard.denies(item)).map(({ digest }) => digest),
  )
  const active = new Set(events.map((event) => event.id))
  const records = new Map<string, ExportedRecord>()
  for (const capture of sources.filter((item) => isSelected(item, period))) {
    const { record, digest, events: described, ...metadata } = capture
    if (denied.has(digest)) continue
    const entry = records.get(digest) ?? { digest, record, provenance: [] }
    const logicalIds = described.map(({ id }) => id).filter((id) => active.has(id))
    entry.provenance.push({ ...metadata, logicalIds })
    records.set(digest, entry)
  }
  return {
    ...period,
    events: events.filter((event) => overlaps(dayRange(event.localDate), period)),
    records: [...records.values()],
  }
}
