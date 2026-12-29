import type { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import type { Capture } from '../../scripts/timeline/adapters/source-store'
import type { TimelineEvent } from '../../src/timeline/events'

import { action } from './context-activity'
import { evidence, initializedStore } from './stored-evidence'
import { temporaryRoots } from './temporary-roots'

export const temporaryRoot = temporaryRoots('timeline-export-privacy-')

export const sha = 'c'.repeat(40)

export const other = { id: 43, name: 'example/other' }

export const removed = [
  action('issue_opened', { number: 7 }),
  action('commit', { sha }),
  action('star', {} as TimelineEvent['resource']),
]

export const active = action('issue_opened', { number: 8 })

export const elsewhere = action('issue_opened', { number: 8 }, other)

export const unnumbered = action(
  'issue_opened',
  { number: 8 },
  { name: 'example/unnumbered' },
)

export const events = [...removed, active, elsewhere, unnumbered]

export const wholeMonth = { from: '2026-11-01', to: '2026-11-30' }

export type Record = Capture['record']

export function storeWithRemovals(captures: Capture[] = []): SnapshotStore {
  const store = initializedStore(temporaryRoot())
  store.update({ events, captures })
  removed.forEach((event) => store.remove(event.id))
  return store
}

export function isExported(store: SnapshotStore, capture: Capture): boolean {
  store.update({ captures: [capture] })
  return store.export(wholeMonth).records.length > 0
}

export const mentions = (record: Record, event = active): boolean =>
  isExported(storeWithRemovals(), evidence({ record, events: [event] }))
