import { Temporal } from '@js-temporal/polyfill'

import {
  eligibleDay,
  shiftDay,
  utcBounds,
  type Period,
} from '../../../src/timeline/calendar'
import type { Manifest } from '../../../src/timeline/dataset'
import type { Selection } from '../../../src/timeline/filters'

function recentlyStale(
  manifest: Manifest,
  period: Period | undefined,
  now: number,
): boolean {
  const day = eligibleDay(new Date(now).toISOString())
  return (
    (!period || (period.from <= day && period.to >= shiftDay(day, -1))) &&
    (!manifest.recentThrough || manifest.recentThrough < day)
  )
}

const dayMs = 86400000

function importIsOld(
  lastUpdated: string,
  period: Period | undefined,
  now: number,
): boolean {
  const updated = Temporal.Instant.from(lastUpdated).epochMilliseconds
  if (now - updated <= dayMs) return false
  if (!period) return true
  const bounds = utcBounds(period)
  return Date.parse(bounds.start) < now && Date.parse(bounds.end) > now - 2 * dayMs
}

export function isStale(
  manifest: Manifest | undefined,
  selection: Selection | undefined,
): boolean {
  if (!selection || !manifest) return false
  const now = Date.now()
  if (manifest.recentThrough !== undefined) {
    return recentlyStale(manifest, selection.period, now)
  }
  if (!manifest.lastUpdated) return false
  return importIsOld(manifest.lastUpdated, selection.period, now)
}

type Notices = {
  hiddenEarlier: boolean
  notYetEligible: boolean
  awaitingCollection: boolean
}

const noNotices: Notices = {
  hiddenEarlier: false,
  notYetEligible: false,
  awaitingCollection: false,
}

function startsBefore(period: Period | undefined, from: string | null): boolean {
  return from !== null && (!period || period.from < from)
}

function waitsForCollection(
  period: Period | undefined,
  through: string | null,
  eligible: string,
): boolean {
  if (through === null || through >= eligible) return false
  return !period || period.to > through
}

export function noticeFlags(
  manifest: Manifest | undefined,
  selection: Selection | undefined,
): Notices {
  if (!manifest?.window || !selection) return noNotices
  const { from, through } = manifest.window
  const { period } = selection
  const eligible = eligibleDay(new Date().toISOString())
  return {
    hiddenEarlier: startsBefore(period, from),
    notYetEligible: period !== undefined && period.to > eligible,
    awaitingCollection: waitsForCollection(period, through, eligible),
  }
}
