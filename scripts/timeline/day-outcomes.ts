import { shiftDay, utcBounds } from '../../src/timeline/calendar'
import type { Coverage } from '../../src/timeline/dataset'
import type { TimelineEvent } from '../../src/timeline/events'

import { periodOf, type Acquisition, type Bounds, type RestSource } from './acquisition'
import type { Capture } from './adapters/source-store'
import { unionRanges, type DayRange } from './day-progress'

type Outcome = { reasons: Set<string>; failed: boolean; partial: boolean }
type Consultation = {
  source: RestSource
  bounds: Bounds
  limitation: string
  ranges?: DayRange[]
}

function coversPartOf(day: string, bounds: Bounds): boolean {
  const full = utcBounds({ from: day, to: day })
  return (
    Date.parse(bounds.start) > Date.parse(full.start) ||
    Date.parse(bounds.end) < Date.parse(full.end)
  )
}

function daysIn({ from, to }: DayRange): string[] {
  const days: string[] = []
  for (let day = from; day <= to; day = shiftDay(day, 1)) days.push(day)
  return days
}

function addCoverage(coverage: Coverage[], next: Coverage): void {
  const last = coverage.at(-1)
  const continues =
    last &&
    shiftDay(last.to, 1) === next.from &&
    last.reasons.join() === next.reasons.join()
  if (continues) last.to = next.to
  else coverage.push(next)
}

// Every selected civil day has independent coverage and settlement. A day may
// be fully processed despite an inherent source limitation.
export class DayOutcomes {
  private readonly days = new Map<string, Outcome>()
  private readonly source: RestSource

  constructor({ source, bounds, limitation, ranges }: Consultation) {
    this.source = source
    for (const day of unionRanges(ranges ?? [periodOf(bounds)]).flatMap(daysIn)) {
      const partial = coversPartOf(day, bounds)
      const reasons = new Set([limitation, ...(partial ? ['partial-day'] : [])])
      this.days.set(day, { reasons, failed: false, partial })
    }
  }

  note({ from, to }: DayRange, reason: string, failed = false): void {
    for (const [day, outcome] of this.days) {
      if (day < from || day > to) continue
      outcome.reasons.add(reason)
      outcome.failed ||= failed
    }
  }

  // Gives nothing and leaves the range pending when what it reads is unusable.
  attempt<T>(range: DayRange, read: () => T): T | undefined {
    try {
      return read()
    } catch {
      this.note(range, 'unverified-resource', true)
      return undefined
    }
  }

  finish(events: TimelineEvent[], captures: Capture[]): Acquisition {
    const outcomes = [...this.days.values()]
    const settled = [...this.days]
      .filter(([, outcome]) => !outcome.failed && !outcome.partial)
      .map(([day]) => ({ from: day, to: day }))
    return {
      events,
      captures,
      coverage: this.coverage(),
      settled: unionRanges(settled),
      failed: outcomes.some((outcome) => outcome.failed),
    }
  }

  private coverage(): Coverage[] {
    const coverage: Coverage[] = []
    for (const [day, outcome] of this.days) {
      const reasons = [...outcome.reasons].sort()
      const status = reasons.length > 1 ? 'partial' : 'consulted'
      addCoverage(coverage, { source: this.source, from: day, to: day, status, reasons })
    }
    return coverage
  }
}
