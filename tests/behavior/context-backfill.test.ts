import { join } from 'node:path'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { backfillContext } from '../../scripts/timeline/context'
import {
  backfillFixture,
  fakeClient,
  tree,
  type Call,
} from '../fixtures/context-github-fakes'
import { contextStores, details, read, renan } from '../fixtures/context-store'

const temporaryStore = contextStores()
const now = Date.parse('2026-12-21T12:00:00Z')
const clock = () => new Date(now).toISOString()

function filledStore() {
  const { events, responses } = backfillFixture()
  const fixture = temporaryStore(clock)
  fixture.store.update({ events })
  return { ...fixture, events, responses }
}

// Runs the backfill again as far as the given request number allows.
async function backfill(
  { store, responses }: { store: SnapshotStore; responses: Record<string, unknown> },
  limitAt?: number,
) {
  const calls: Call[] = []
  const client = fakeClient(responses, calls, { limitAt })
  const { summary, exitCode } = await backfillContext(store, client, undefined, now)
  return { summary, exitCode, paths: calls.map(({ path }) => path) }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now })
})
afterEach(() => {
  vi.useRealTimers()
})

it('resumes an interrupted backfill to the uninterrupted result', async () => {
  const interrupted = filledStore()
  const uninterrupted = filledStore()

  const first = await backfill(interrupted, 4)
  const second = await backfill(interrupted)
  const full = await backfill(uninterrupted)

  expect(first.summary.pending).toBeGreaterThan(0)
  expect([first.exitCode, second.exitCode, second.summary.pending]).toEqual([2, 0, 0])
  expect(full.summary).toMatchObject({
    captured: 5,
    unavailable: 0,
    notAuthored: 0,
    pending: 0,
  })
  expect(tree(interrupted.store.root)).toEqual(tree(uninterrupted.store.root))
  const shared = full.paths.filter((path) => path === '/repos/example/project/pulls/7')
  expect(shared).toHaveLength(1)
})

it('makes no requests and changes no bytes after a complete backfill', async () => {
  const filled = filledStore()
  const before = filled.store.read().events
  await backfill(filled)
  const settledBytes = tree(filled.store.root)

  const { summary, paths } = await backfill(filled)

  expect(paths).toEqual([])
  expect(summary).toMatchObject({ captured: 0, pending: 0 })
  expect(tree(filled.store.root)).toEqual(settledBytes)
  expect(filled.store.read().events).toEqual(before)
})

it('publishes the backfilled texts and repositories', async () => {
  const filled = filledStore()
  await backfill(filled)

  filled.store.prepare(filled.target)

  expect(details(filled.target).map((detail) => [detail.id, detail.text])).toEqual([
    ['repo:42:issue_opened:3', 'Issue body'],
    ['repo:42:pr_merged:7', 'PR body'],
    ['repo:42:pr_opened:7', 'PR body'],
    ['repo:43:commit:' + 'd'.repeat(40), 'Commit subject\n\nCommit body'],
    ['repo:43:issue_comment:501', 'Comment body'],
  ])
  const { repositories } = read(filled.target, 'repositories.json')
  expect(repositories.map((entry: { fullName?: string }) => entry.fullName)).toEqual([
    'example/project',
    'example/second',
  ])
})

it('limits the backfill to events in an inclusive civil interval', async () => {
  const { store, responses } = filledStore()
  const calls: Call[] = []
  const day = { from: '2026-11-29', to: '2026-11-29' }

  const result = await backfillContext(store, fakeClient(responses, calls), day, now)

  expect(calls.map((call) => call.path)).toEqual([
    '/repos/example/project',
    '/repos/example/project/issues/3',
  ])
  expect(result.summary).toMatchObject({ captured: 1, pending: 0 })
})

const sha = 'd'.repeat(40)
const file = {
  filename: 'src/a.ts',
  status: 'modified',
  additions: 3,
  deletions: 1,
  changes: 4,
}

it('stores a backfilled commit with its message and per-file statistics but without diffs', async () => {
  const { store, target } = temporaryStore(clock)
  const { events, responses } = backfillFixture()
  const commit = events.find((event) => event.type === 'commit')!
  responses['/repos/example/second/commits/' + sha] = {
    sha,
    author: renan,
    commit: { message: 'Fix the cursor' },
    files: [{ ...file, patch: '@@ -1 +1 @@ secret diff' }],
  }
  store.update({ events: [commit] })

  await backfill({ store, responses })
  store.prepare(target)

  expect(details(target).map((detail) => [detail.id, detail.text])).toEqual([
    [commit.id, 'Fix the cursor'],
  ])
  const exported = store.export({ from: commit.localDate, to: commit.localDate })
  const { record } = exported.records.find((entry) => entry.record.sha === sha)!
  expect(record.files).toEqual([file])
  expect(Object.values(tree(join(store.root, 'source-objects'))).join()).not.toContain(
    'secret diff',
  )
})
