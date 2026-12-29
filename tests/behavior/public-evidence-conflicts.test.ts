import { expect, it } from 'vitest'

import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { reply } from '../fixtures/github-routes'
import { renan } from '../fixtures/public-activity'
import { day, syncRouteClient, syncStore } from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-public-evidence-capture-')

it('settles a public action with a factual fallback after anonymous optional detail fails', async () => {
  const root = temporaryRoot()
  const store = syncStore(root)
  const raw = {
    id: '990',
    type: 'IssuesEvent',
    actor: renan,
    repo: { id: 42, name: 'example/project' },
    created_at: '2026-12-19T12:00:00Z',
    payload: { action: 'opened', issue: { number: 8 } },
  }
  const unavailable = () =>
    syncRouteClient(
      { '*/events/public': [raw], '/repos/*': reply(429, { 'retry-after': '3600' }) },
      { token: 'fixture-token' },
    )
  const first = unavailable()
  const now = Date.parse('2026-12-20T12:00:00Z')
  const result = await synchronize(store, first.client, 'recent', { now })
  expect(result.failed).toBe(false)
  expect(result.snapshot.events[0].subject).toBe('Issue #8')
  expect(
    result.snapshot.manifest.months[0].coverage.some((coverage) =>
      coverage.reasons.includes('optional-detail-unavailable'),
    ),
  ).toBe(true)
  expect(result.snapshot.sources.map((source) => source.record)).toEqual([raw])
  expect(result.context).toMatchObject({ captured: 0, pending: 1 })
  const second = unavailable()
  const retry = await synchronize(new SnapshotStore(root), second.client, 'recent', {
    now,
  })
  expect(second.calls.map(({ path }) => path)).toEqual(['/repos/example/project'])
  const details = [...first.calls, ...second.calls].filter(({ path }) =>
    path.startsWith('/repos/'),
  )
  expect(details.filter(({ authenticated }) => authenticated)).toEqual([])
  expect(retry.context).toMatchObject({ pending: 1 })
  expect(retry.snapshot.sources.map((source) => source.record)).toEqual([raw])
})

it('reports a conflicting repeatable transition even when the two records claim the same official occurrence', async () => {
  const root = temporaryRoot()
  const store = syncStore(root)
  const raw = {
    id: '800',
    type: 'IssuesEvent',
    actor: renan,
    repo: { id: 42, name: 'example/project' },
    created_at: '2026-12-19T12:00:00Z',
    payload: { action: 'closed', issue: { number: 8, title: 'Issue 8' } },
  }
  const conflict = {
    ...raw,
    payload: { ...raw.payload, issue: { number: 9, title: 'Issue 9' } },
  }
  const client = (record: unknown) =>
    syncRouteClient({ '*/events/public': [record], '/repos/*': reply(503) }).client
  const period = day('2026-12-19')
  const now = Date.parse('2026-12-20T12:00:00Z')
  const first = await synchronize(store, client(raw), period, { now })
  expect(first.failed).toBe(false)
  const result = await synchronize(new SnapshotStore(root), client(conflict), period, {
    now,
  })
  expect(result.failed).toBe(true)
  expect(result.snapshot.events).toEqual(first.snapshot.events)
  expect(result.snapshot.sources.map((source) => source.record)).toEqual(
    expect.arrayContaining([raw, conflict]),
  )
  expect(
    result.snapshot.sources.find(
      (source) =>
        (source.record.payload as { issue: { number: number } }).issue.number === 9,
    ),
  ).toMatchObject({ events: [], retryable: true })
})
