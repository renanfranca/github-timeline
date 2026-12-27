import { civilDate, parsePeriod, periodMonths } from '../../../src/timeline/calendar'
import { coverageSchema, serialize, type Coverage } from '../../../src/timeline/dataset'
import { compareText, type Source } from '../../../src/timeline/events'
import type { Snapshot, Update } from './snapshot-storage'

const ARCHIVE_DISQUALIFIERS = [
  'archive-invalid-record',
  'archive-invalid-or-failed-record',
  'identity-conflict',
  'unverified-commit',
  'unverified-pr-transition',
  'unverified-commit-comparison',
]

function subtractCoverage(record: Coverage, interval: Coverage): Coverage[] {
  if (record.source !== interval.source || record.to < interval.from || record.from > interval.to) return [record]
  const remaining: Coverage[] = []
  if (record.from < interval.from) remaining.push({ ...record, to: civilDate(interval.from).subtract({ days: 1 }).toString() })
  if (record.to > interval.to) remaining.push({ ...record, from: civilDate(interval.to).add({ days: 1 }).toString() })
  return remaining
}

function fullArchiveConsultation(record: Coverage): boolean {
  return record.source === 'gharchive' && record.status !== 'deferred' &&
    record.reasons.includes('archive-declared-full') &&
    !record.reasons.some(reason => ARCHIVE_DISQUALIFIERS.includes(reason))
}

function isExpiredEventsFeed(record: Coverage): boolean {
  return record.source === 'rest-events' && record.status === 'partial' &&
    record.reasons.includes('events-missed-window') &&
    record.reasons.every(reason => reason === 'events-missed-window' || reason === 'events-retention-limit')
}

function isArchiveDiagnostic(record: Coverage): boolean {
  return record.source === 'gharchive' &&
    record.reasons.some(reason => reason.includes('invalid') || reason.includes('failed') || reason === 'identity-conflict')
}

function archiveDiagnosticOverlap(incoming: Coverage, consulted: Coverage): Coverage | undefined {
  if (!isArchiveDiagnostic(incoming) || consulted.source !== 'gharchive') return undefined
  if (incoming.from > consulted.to || incoming.to < consulted.from) return undefined
  return {
    ...incoming,
    from: incoming.from > consulted.from ? incoming.from : consulted.from,
    to: incoming.to < consulted.to ? incoming.to : consulted.to,
  }
}

function canCoalesce(previous: Coverage, current: Coverage): boolean {
  return previous.source === current.source &&
    previous.status === current.status &&
    serialize(previous.reasons) === serialize(current.reasons) &&
    civilDate(previous.to).add({ days: 1 }).toString() === current.from
}

function coalesceCoverage(ordered: Coverage[]): Coverage[] {
  const merged: Coverage[] = []
  for (const record of ordered) {
    const previous = merged.at(-1)
    if (previous && canCoalesce(previous, record)) {
      merged[merged.length - 1] = { ...previous, to: record.to }
    } else {
      merged.push(record)
    }
  }
  return merged
}

export function mergeCoverage(records: Coverage[], incoming: Coverage): Coverage[] {
  let additions = [incoming]
  const expiredFeed = isExpiredEventsFeed(incoming)
  const preserved = records.filter(record => record.status === 'consulted' || fullArchiveConsultation(record) ||
    expiredFeed && record.source === 'rest-events')
  let separate: Coverage[] = []
  if (incoming.status !== 'consulted' && !fullArchiveConsultation(incoming)) {
    for (const consulted of preserved) {
      const overlap = archiveDiagnosticOverlap(incoming, consulted)
      if (overlap) separate.push(overlap)
      additions = additions.flatMap(record => subtractCoverage(record, consulted))
    }
  }
  let remaining = records
  for (const addition of additions) remaining = remaining.flatMap(record => subtractCoverage(record, addition))
  // Repeated failed samples retain the original full consultation and one copy of the diagnostic.
  separate = separate.filter(record => !remaining.some(existing => serialize(existing) === serialize(record)))
  const ordered = [...remaining, ...additions, ...separate].sort((a, b) => compareText(a.source + a.from + a.to, b.source + b.from + b.to))
  return coalesceCoverage(ordered)
}

function clipCoverage(coverage: Coverage, month: string): Coverage {
  const period = parsePeriod(new URLSearchParams({ month }), '')
  return {
    ...coverage,
    from: coverage.from > period.from ? coverage.from : period.from,
    to: coverage.to < period.to ? coverage.to : period.to,
  }
}

export function mergeMonthCoverages(previous: Snapshot, update: Update, conflictSources: Set<Source>): Map<string, Coverage[]> {
  const coverages = new Map<string, Coverage[]>()
  for (const entry of previous.manifest.months) {
    const touchesRemoved = update.removeId && previous.events.some(event => event.id === update.removeId && event.localDate.startsWith(entry.month))
    if (entry.coverage.length || entry.count === 0 || touchesRemoved) coverages.set(entry.month, entry.coverage)
  }
  for (const item of update.coverage ?? []) {
    const coverage = coverageSchema.parse(conflictSources.has(item.source) ? {
      ...item, status: 'partial', reasons: [...new Set([...item.reasons, 'identity-conflict'])].sort(),
    } : item)
    for (const month of periodMonths(parsePeriod(new URLSearchParams({ from: coverage.from, to: coverage.to }), ''))) {
      coverages.set(month, mergeCoverage(coverages.get(month) ?? [], clipCoverage(coverage, month)))
    }
  }
  return coverages
}
