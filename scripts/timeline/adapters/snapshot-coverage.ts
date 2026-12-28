import { parsePeriod, periodMonths, shiftDay } from '../../../src/timeline/calendar'
import { coverageSchema, serialize, type Coverage } from '../../../src/timeline/dataset'
import { compareText, type Source } from '../../../src/timeline/events'
import { clipRange, earlierDay, laterDay, type DayRange } from '../day-progress'

import type { Snapshot, Update } from './snapshot-storage'

const archiveDisqualifiers = [
  'archive-invalid-record',
  'archive-invalid-or-failed-record',
  'identity-conflict',
  'unverified-commit',
  'unverified-pr-transition',
  'unverified-commit-comparison',
]
const expiredFeedReasons = ['events-missed-window', 'events-retention-limit']

function isFullArchiveImport({ source, status, reasons }: Coverage): boolean {
  return (
    source === 'gharchive' &&
    status !== 'deferred' &&
    reasons.includes('archive-declared-full') &&
    !reasons.some((reason) => archiveDisqualifiers.includes(reason))
  )
}

// Only another conclusive record replaces the days of a conclusive one.
function isConclusive(record: Coverage): boolean {
  return record.status === 'consulted' || isFullArchiveImport(record)
}

function isExpiredFeed({ source, status, reasons }: Coverage): boolean {
  return (
    source === 'rest-events' &&
    status === 'partial' &&
    reasons.includes('events-missed-window') &&
    reasons.every((reason) => expiredFeedReasons.includes(reason))
  )
}

function isArchiveDiagnostic({ source, reasons }: Coverage): boolean {
  return (
    source === 'gharchive' &&
    reasons.some(
      (reason) => reason === 'identity-conflict' || /invalid|failed/.test(reason),
    )
  )
}

function clipCoverage(record: Coverage, limits: DayRange): Coverage[] {
  const clipped = { ...record, ...clipRange(record, limits) }
  return clipped.from <= clipped.to ? [clipped] : []
}

function without(records: Coverage[], { source, from, to }: Coverage): Coverage[] {
  return records.flatMap((record) => {
    if (record.source !== source) return [record]
    const before = { ...record, to: earlierDay(record.to, shiftDay(from, -1)) }
    const after = { ...record, from: laterDay(record.from, shiftDay(to, 1)) }
    return [before, after].filter((piece) => piece.from <= piece.to)
  })
}

function continues(previous: Coverage, current: Coverage): boolean {
  const { from, to } = previous
  const extended = { ...current, from, to }
  return serialize(previous) === serialize(extended) && shiftDay(to, 1) === current.from
}

function coalesce(records: Coverage[]): Coverage[] {
  const placeOf = ({ source, from, to }: Coverage): string => source + from + to
  const merged: Coverage[] = []
  for (const record of [...records].sort((a, b) => compareText(placeOf(a), placeOf(b)))) {
    const previous = merged.at(-1)
    if (previous && continues(previous, record)) previous.to = record.to
    else merged.push({ ...record })
  }
  return merged
}

function mergeCoverage(records: Coverage[], incoming: Coverage): Coverage[] {
  const conclusive = isConclusive(incoming)
  const expiredFeed = isExpiredFeed(incoming)
  const kept = records.filter(
    (record) => !conclusive && (expiredFeed || isConclusive(record)),
  )
  const additions = kept.reduce(without, [incoming])
  const remaining = additions.reduce(without, records)
  // Repeated failed samples retain the original full consultation and one copy of the diagnostic.
  const stored = new Set(remaining.map(serialize))
  const diagnostics = isArchiveDiagnostic(incoming)
    ? kept
        .filter((record) => record.source === incoming.source)
        .flatMap((record) => clipCoverage(incoming, record))
        .filter((record) => !stored.has(serialize(record)))
    : []
  return coalesce([...remaining, ...additions, ...diagnostics])
}

function withConflict(coverage: Coverage): Coverage {
  const reasons = [...new Set([...coverage.reasons, 'identity-conflict'])].sort()
  return { ...coverage, status: 'partial', reasons }
}

function storedCoverages(previous: Snapshot, update: Update): Map<string, Coverage[]> {
  const removed = previous.events.find((event) => event.id === update.removeId)
  const kept = previous.manifest.months.filter(
    ({ month, count, coverage }) =>
      coverage.length || count === 0 || removed?.localDate.startsWith(month),
  )
  return new Map(kept.map(({ month, coverage }) => [month, coverage]))
}

export function mergeMonthCoverages(
  previous: Snapshot,
  update: Update,
  conflictSources: Set<Source>,
): Map<string, Coverage[]> {
  const coverages = storedCoverages(previous, update)
  for (const item of update.coverage ?? []) {
    const contested = conflictSources.has(item.source)
    const coverage = coverageSchema.parse(contested ? withConflict(item) : item)
    const { from, to } = coverage
    const period = parsePeriod(new URLSearchParams({ from, to }))
    for (const month of periodMonths(period)) {
      const limits = parsePeriod(new URLSearchParams({ month }))
      const [incoming] = clipCoverage(coverage, limits)
      coverages.set(month, mergeCoverage(coverages.get(month) ?? [], incoming))
    }
  }
  return coverages
}
