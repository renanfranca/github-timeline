import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import type { Capture } from '../../scripts/timeline/adapters/source-store'
import type { TimelineEvent } from '../../src/timeline/events'
import { temporaryRoots } from './temporary-roots'

export { maintainer, renan } from './public-activity'

export function contextStores() {
  const temporaryRoot = temporaryRoots('timeline-context-')
  return (clock = () => '2026-12-20T13:00:00Z') => {
    const root = temporaryRoot()
    const store = new SnapshotStore(join(root, 'timeline-data'), clock)
    store.initialize()
    return { root, store, target: join(root, 'public') }
  }
}

export function capture(
  events: TimelineEvent[],
  record: Record<string, unknown>,
  overrides: Partial<Capture> = {},
): Capture {
  return {
    source: 'rest-search',
    identity: 'capture:' + events.map((event) => event.id).join(','),
    day: events[0]?.localDate ?? '2026-11-30',
    capturedAt: '2026-11-30T13:00:00Z',
    kind: 'original',
    events,
    record,
    ...overrides,
  }
}

export function read(target: string, file: string) {
  return JSON.parse(readFileSync(join(target, file), 'utf8'))
}

export function details(target: string, month = '2026-11') {
  return read(target, 'details/' + month.slice(0, 4) + '/' + month + '.json')
    .details as Record<string, unknown>[]
}
