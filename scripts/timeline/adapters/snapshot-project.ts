import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { parsePeriod } from '../../../src/timeline/calendar'
import {
  detailFileSchema,
  detailFilename,
  manifestSchema,
  monthlySchema,
  publicMonthlySchema,
  publicVersion,
  repositoriesFilename,
  repositoryFileSchema,
  serialize,
  type Coverage,
  type Detail,
  type Manifest,
  type PublicEvent,
} from '../../../src/timeline/dataset'
import { compareText, type TimelineEvent } from '../../../src/timeline/events'
import { ContextIndex } from '../context'
import { earlierDay, laterDay, type DayRange } from '../day-progress'

import { digest, type Snapshot, type StorageManifest } from './snapshot-storage'

type StoredMonth = StorageManifest['months'][number]
type PublicMonth = Manifest['months'][number]
type Selection = { events: TimelineEvent[]; coverage: Coverage[] }

const conflictGap = 'Unresolved event identity conflict'

function clip({ from, to }: DayRange, limits: DayRange): DayRange {
  return { from: laterDay(from, limits.from), to: earlierDay(to, limits.to) }
}

class SnapshotProjection {
  readonly files = new Map<string, string>()
  private readonly events: TimelineEvent[] = []
  private readonly context: ContextIndex

  constructor(
    private readonly snapshot: Snapshot,
    private readonly objectsPath: string,
  ) {
    this.context = new ContextIndex(snapshot.sources, snapshot.manifest.context)
  }

  project(): void {
    const { lastUpdated, window, recentThrough, months: stored } = this.snapshot.manifest
    const months = stored.flatMap((entry) => this.projectMonth(entry) ?? [])
    const reasons = months.flatMap(({ coverage }) =>
      coverage.flatMap((record) => record.reasons),
    )
    const manifest = manifestSchema.parse({
      version: publicVersion,
      lastUpdated,
      window,
      recentThrough,
      months,
      gaps: reasons.includes('identity-conflict') ? [conflictGap] : [],
      repositories: this.projectRepositories(),
    })
    this.files.set('manifest.json', serialize(manifest))
  }

  private add(filename: string, contents: unknown): { filename: string; digest: string } {
    const bytes = serialize(contents)
    this.files.set(filename, bytes)
    return { filename, digest: digest(bytes) }
  }

  // A month that the window cuts is published only when something is left in it.
  private select(entry: StoredMonth): Selection | undefined {
    const { window } = this.snapshot.manifest
    const period = parsePeriod(new URLSearchParams({ month: entry.month }))
    const { from, through } = window
    const limits = { from: from ?? period.from, to: through ?? period.to }
    const visible = clip(period, limits)
    const coverage = entry.coverage
      .map((record) => ({ ...record, ...clip(record, visible) }))
      .filter((record) => record.from <= record.to)
    const events = this.readMonth(entry).filter(
      ({ localDate }) => localDate >= visible.from && localDate <= visible.to,
    )
    const whole = visible.from === period.from && visible.to === period.to
    return whole || events.length || coverage.length ? { events, coverage } : undefined
  }

  private readMonth(entry: StoredMonth): TimelineEvent[] {
    const bytes = readFileSync(join(this.objectsPath, entry.digest + '.json'))
    return monthlySchema.parse(JSON.parse(bytes.toString())).events
  }

  private projectMonth(entry: StoredMonth): PublicMonth | undefined {
    const selection = this.select(entry)
    if (!selection) return undefined
    const { month, filename } = entry
    const { events, coverage } = selection
    this.events.push(...events)
    const details = events
      .flatMap((event) => this.context.detail(event) ?? [])
      .sort((a, b) => compareText(a.id, b.id))
    const detailed = new Set(details.map((detail) => detail.id))
    const rows: PublicEvent[] = events.map((event) =>
      detailed.has(event.id) ? { ...event, details: true } : event,
    )
    const contents = { version: publicVersion, month, events: rows }
    const file = this.add(filename, publicMonthlySchema.parse(contents))
    const published = { ...entry, count: events.length, coverage, digest: file.digest }
    return details.length
      ? { ...published, details: this.projectDetails(month, details) }
      : published
  }

  private projectDetails(month: string, details: Detail[]): PublicMonth['details'] {
    const contents = detailFileSchema.parse({ version: publicVersion, month, details })
    return { ...this.add(detailFilename(month), contents), count: details.length }
  }

  private projectRepositories(): Manifest['repositories'] {
    if (!this.events.length) return null
    const repositories = this.context.repositories(this.events)
    const contents = { version: publicVersion, repositories }
    return this.add(repositoriesFilename, repositoryFileSchema.parse(contents))
  }
}

export function projectSnapshot(
  snapshot: Snapshot,
  objectsPath: string,
): Map<string, string> {
  const projection = new SnapshotProjection(snapshot, objectsPath)
  projection.project()
  return projection.files
}
