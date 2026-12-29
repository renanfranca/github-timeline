import { expect, it } from 'vitest'

import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import {
  collect,
  hit,
  issueEvent,
  officialId,
  onlyFeed,
  onlySearch,
  period,
  provisionalId,
  published,
  raw,
} from '../fixtures/provisional-issue'
import { syncStore } from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-provisional-')

const other = issueEvent('801', { number: 9, title: 'Other issue' })

const reusedName = issueEvent(
  '802',
  { title: 'Different repository', created_at: '2026-12-19T13:00:00Z' },
  { repo: { id: 43, name: 'example/project' }, created_at: '2026-12-19T13:00:00Z' },
)

it.each([
  {
    order: 'Search first',
    first: onlySearch,
    replay: { hits: [], feed: [raw, other, reusedName] },
    removed: provisionalId,
  },
  {
    order: 'Events first',
    first: onlyFeed,
    replay: { hits: [hit], feed: [other, reusedName] },
    removed: officialId,
  },
])(
  'keeps a removed provisional or numeric issue excluded across source replay ($order)',
  async ({ first, replay, removed }) => {
    const root = temporaryRoot()
    const store = syncStore(root)
    const collected = await collect(root, first, 'recent')
    expect(collected.snapshot.events.map(({ id }) => id)).toEqual([removed])
    store.remove(removed)

    const replayed = await collect(root, replay, period)

    expect([collected.failed, replayed.failed]).toEqual([false, false])
    const restarted = new SnapshotStore(root)
    const kept = ['repo:42:issue_opened:9', 'repo:43:issue_opened:8']
    expect(sortedIds(restarted.rebuild())).toEqual(kept)
    expect(sortedIds(restarted.remove(removed))).toEqual(kept)
    const records = restarted.validate().sources.map((source) => source.record)
    expect(records).toEqual(expect.arrayContaining([hit, raw, other, reusedName]))
    const exported = restarted.export(period)
    expect(sortedIds(exported)).toEqual(kept)
    const exportedRecords = exported.records.map(({ record }) => record)
    expect(exportedRecords).toEqual(expect.arrayContaining([other, reusedName]))
    expect(exportedRecords).not.toContainEqual(hit)
    expect(exportedRecords).not.toContainEqual(raw)
    expect(published(restarted, root)).toBe(2)
  },
)

const sortedIds = ({ events }: { events: { id: string }[] }) =>
  events.map(({ id }) => id).sort()
