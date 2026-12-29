import type { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'

import { initializedStore } from './stored-evidence'
import { temporaryRoots } from './temporary-roots'

type Coverage = NonNullable<Parameters<SnapshotStore['update']>[0]['coverage']>[number]
export type Row = [string, string, string, ...string[]]

const names = { E: 'rest-events', S: 'rest-search', A: 'gharchive' } as const
const statuses = { ok: 'consulted', part: 'partial', late: 'deferred' } as const

// One row reads as source, days of November, status and reasons.
export function coverageOf([source, days, status, ...reasons]: Row): Coverage {
  const [from, to] = days.split('-').map((day) => `2026-11-${day}`)
  return {
    source: names[source as keyof typeof names],
    from,
    to,
    status: statuses[status as keyof typeof statuses],
    reasons,
  }
}

export function rowMerger(): (...steps: Row[]) => Row[] {
  const temporaryRoot = temporaryRoots('timeline-coverage-')
  return (...steps) => mergedRows(temporaryRoot(), ...steps)
}

function mergedRows(root: string, ...steps: Row[]): Row[] {
  const store = initializedStore(root)
  for (const step of steps) store.update({ coverage: [coverageOf(step)] })
  const [month] = store.validate().manifest.months
  const sources = Object.fromEntries(Object.entries(names).map(([k, v]) => [v, k]))
  const shorts = Object.fromEntries(Object.entries(statuses).map(([k, v]) => [v, k]))
  return month.coverage.map(({ source, from, to, status, reasons }) => [
    sources[source],
    `${from.slice(-2)}-${to.slice(-2)}`,
    shorts[status],
    ...reasons,
  ])
}
