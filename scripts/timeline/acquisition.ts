import { localDate, shiftDay, utcBounds, type Period } from '../../src/timeline/calendar'
import type { Coverage } from '../../src/timeline/dataset'
import type { TimelineEvent } from '../../src/timeline/events'
import type { Capture } from './adapters/source-store'
import { unionRanges, type DayRange } from './day-progress'

export type Acquisition = { events: TimelineEvent[]; captures: Capture[]; coverage: Coverage[]; failed: boolean; settled: DayRange[] }
export type Bounds = { start: string; end: string }
export type RestSource = 'rest-events' | 'rest-search'
export type PollState = { nextPollAt: number }
export type CollectorState = { poll?: PollState; retryAt?: number; publicRetryAt?: number }
export const dayMs = 86400000

export function periodOf(bounds: Bounds): Period {
  return { kind: 'interval', from: localDate(bounds.start), to: localDate(new Date(Date.parse(bounds.end) - 1).toISOString()) }
}

export function inBounds(timestamp: string, bounds: Bounds): boolean {
  const instant = Date.parse(timestamp)
  return instant >= Date.parse(bounds.start) && instant < Date.parse(bounds.end)
}

export function recordKey(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : 'unresolved'
}

// Every selected civil day has independent coverage and settlement. A day may
// be fully processed despite an inherent source limitation.
export class Outcomes {
  private readonly days = new Map<string, { reasons: Set<string>; failed: boolean; partial: boolean }>()

  constructor(private readonly source: RestSource, bounds: Bounds, limitation: string, ranges: DayRange[] = [periodOf(bounds)]) {
    for (const range of unionRanges(ranges)) {
      for (let day = range.from; day <= range.to; day = shiftDay(day, 1)) {
        const full = utcBounds({ kind: 'date', from: day, to: day })
        const partial = Date.parse(bounds.start) > Date.parse(full.start) || Date.parse(bounds.end) < Date.parse(full.end)
        this.days.set(day, { reasons: new Set([limitation, ...(partial ? ['partial-day'] : [])]), failed: false, partial })
      }
    }
  }

  note(range: DayRange, reason: string, failed = false) {
    for (const [day, outcome] of this.days) {
      if (day < range.from || day > range.to) continue
      outcome.reasons.add(reason)
      outcome.failed ||= failed
    }
  }

  finish(events: TimelineEvent[], captures: Capture[]): Acquisition {
    const coverage: Coverage[] = []
    const settled: DayRange[] = []
    let failed = false
    for (const [day, outcome] of this.days) {
      const reasons = [...outcome.reasons].sort()
      const status = outcome.failed || outcome.partial || reasons.length > 1 ? 'partial' : 'consulted'
      const last = coverage.at(-1)
      if (last && shiftDay(last.to, 1) === day && last.status === status && last.reasons.join() === reasons.join()) last.to = day
      else coverage.push({ source: this.source, from: day, to: day, status, reasons })
      if (!outcome.failed && !outcome.partial) settled.push({ from: day, to: day })
      failed ||= outcome.failed
    }
    return { events, captures, coverage, settled: unionRanges(settled), failed }
  }
}
