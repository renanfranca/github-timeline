import { expect, it } from 'vitest'

import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import {
  collect,
  hit,
  now,
  officialId,
  onlyFeed,
  onlySearch,
  period,
  published,
  raw,
  timestamp,
  unavailableRepository,
} from '../fixtures/provisional-issue'
import { syncStore } from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-provisional-')

const both = { hits: [hit], feed: [raw] }

it.each([
  { order: 'together', first: both, second: both, subject: 'Search title' },
  { order: 'Search first', first: onlySearch, second: onlyFeed, subject: 'Search title' },
  { order: 'Events first', first: onlyFeed, second: onlySearch, subject: 'Events title' },
])(
  'reconciles an issue with unavailable repository metadata ($order)',
  async ({ first, second, subject }) => {
    const root = temporaryRoot()
    syncStore(root)

    const collected = await collect(root, first, 'recent')
    const { snapshot, failed } = await collect(root, second, period)

    expect([collected.failed, failed]).toEqual([false, false])
    expect(collected.snapshot.events).toHaveLength(1)
    expect(snapshot.events).toHaveLength(1)
    expect(snapshot.events[0]).toMatchObject({
      id: officialId,
      subject,
      timestamp,
      sourceRefs: [
        { source: 'rest-events', id: '800' },
        { source: 'rest-search', id: 'issue_opened:8' },
      ],
    })
    expect(snapshot.sources).toHaveLength(2)
    const records = snapshot.sources.map((capture) => capture.record)
    expect(records).toEqual(expect.arrayContaining([hit, raw]))
    const restarted = new SnapshotStore(root)
    expect(restarted.rebuild().events).toEqual(snapshot.events)
    const provenances = restarted
      .export(period)
      .records.flatMap((item) => item.provenance)
    expect(provenances).toEqual(
      provenances.map(() =>
        expect.objectContaining({ logicalIds: expect.arrayContaining([officialId]) }),
      ),
    )
    expect(published(restarted, root)).toBe(1)
  },
)

it('reads an unavailable repository without credentials', async () => {
  const { client, calls } = unavailableRepository([hit], [])

  await synchronize(syncStore(temporaryRoot()), client, 'recent', { now })

  const repository = calls.filter(({ path }) => path === '/repos/example/project')
  expect(repository.length).toBeGreaterThan(0)
  expect(repository.filter(({ authenticated }) => authenticated)).toEqual([])
})
