import { localDate, type Period } from '../../src/timeline/calendar'
import type { Coverage } from '../../src/timeline/dataset'
import type { TimelineEvent } from '../../src/timeline/events'

import type { Capture } from './adapters/source-store'
import type { DayRange } from './day-progress'

export type Acquisition = {
  events: TimelineEvent[]
  captures: Capture[]
  coverage: Coverage[]
  failed: boolean
  settled: DayRange[]
}
export type Bounds = { start: string; end: string }
export type RestSource = 'rest-events' | 'rest-search'
export type PollState = { nextPollAt: number }
export type CollectorState = {
  poll?: PollState
  retryAt?: number
  publicRetryAt?: number
}
export type PolledAcquisition = Acquisition & { state?: PollState }

export const retentionMs = 30 * 86_400_000

export function periodOf(bounds: Bounds): Period {
  const last = new Date(Date.parse(bounds.end) - 1).toISOString()
  return { kind: 'interval', from: localDate(bounds.start), to: localDate(last) }
}

export function dayOf(timestamp: string): DayRange {
  const day = localDate(timestamp)
  return { from: day, to: day }
}

export function inBounds(timestamp: string, bounds: Bounds): boolean {
  const instant = Date.parse(timestamp)
  return instant >= Date.parse(bounds.start) && instant < Date.parse(bounds.end)
}

export function recordKey(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : 'unresolved'
}
