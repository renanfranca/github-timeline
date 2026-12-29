import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { reply } from '../fixtures/github-routes'
import { maintainer } from '../fixtures/public-activity'
import {
  commitHit,
  pushEvent,
  syncRouteClient,
  syncStore,
} from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-compare-')
const head = 'b'.repeat(40)
const older = 'c'.repeat(40)
const settledDay = [{ from: '2026-12-19', to: '2026-12-19' }]
const file = {
  filename: 'src/cursor.ts',
  status: 'modified',
  additions: 2,
  deletions: 0,
  changes: 2,
}

const commit = (sha: string, date: string, message: string, fields = {}) =>
  commitHit(sha, date, { commit: { author: { date }, message }, ...fields })

const comparison = {
  status: 'ahead',
  total_commits: 4,
  commits: [
    commit(head, '2026-12-20T09:00:00Z', 'Contact public@example.test'),
    { sha: 'e'.repeat(40), author: { id: 'malformed' } },
    commit(older, '2026-12-19T09:00:00Z', 'Earlier work'),
    commit('d'.repeat(40), '2026-12-19T09:00:00Z', 'Someone else', {
      author: maintainer,
    }),
  ],
  files: [{ ...file, patch: '@@ -0,0 +1,2 @@ comparison diff' }],
}

// Synchronizes the day of a push to a feature branch, whose comparison has the given answer.
async function synchronizePush(root: string, compared: unknown, time: string) {
  const { client, calls } = syncRouteClient({
    '*/events/public': [
      pushEvent('900', '2026-12-20T10:00:00Z', { ref: 'refs/heads/feature', head }),
    ],
    '/repos/example/project/compare/*': compared,
  })
  const now = Date.parse(time)
  const { failed, snapshot } = await synchronize(
    new SnapshotStore(root),
    client,
    'recent',
    { now },
  )
  return { failed, snapshot, settled: snapshot.manifest.collector.settled, calls }
}

function storeWithSettledDay(): string {
  const root = temporaryRoot()
  const settled = { 'rest-events': settledDay, 'rest-search': settledDay }
  syncStore(root).update({ recentFrom: '2026-12-19', settled })
  return root
}

it('leaves the day of a push pending while its comparison is unavailable', async () => {
  const root = storeWithSettledDay()

  const { failed, snapshot, settled } = await synchronizePush(
    root,
    reply(503),
    '2026-12-21T12:00:00Z',
  )

  expect(failed).toBe(true)
  expect(snapshot.events.map((row) => row.type)).toEqual(['push'])
  expect(settled['rest-events']).toEqual(settledDay)
})

it('retries an unfinished push comparison and adds an older authored child without reopening its day', async () => {
  const root = storeWithSettledDay()
  await synchronizePush(root, reply(503), '2026-12-21T12:00:00Z')

  const retry = await synchronizePush(root, comparison, '2026-12-21T18:00:00Z')

  expect(retry.failed).toBe(false)
  expect(
    retry.snapshot.events.map((row) => [row.type, row.localDate, row.subject]),
  ).toEqual([
    ['push', '2026-12-20', 'refs/heads/feature'],
    ['commit', '2026-12-20', 'Contact public@example.test'],
    ['commit', '2026-12-19', 'Earlier work'],
  ])
  expect(retry.calls.filter(({ path }) => path.startsWith('/search/'))).toEqual([])
  expect(retry.settled['rest-events']).toEqual([{ from: '2026-12-19', to: '2026-12-20' }])

  const { calls } = await synchronizePush(root, comparison, '2026-12-21T19:00:00Z')

  expect(calls).toEqual([])
})

it('stores the comparison of a push without the text of its changes', async () => {
  const root = storeWithSettledDay()

  const { snapshot } = await synchronizePush(root, comparison, '2026-12-21T12:00:00Z')

  const stored = snapshot.sources.filter(({ kind }) => kind === 'comparison')
  expect(stored.map(({ record }) => record.files)).toEqual([[file]])
  expect(stored.map(({ record }) => record.commits)).toEqual([
    expect.objectContaining({ length: 4 }),
  ])
  const objects = join(root, 'source-objects')
  const bytes = readdirSync(objects).map((name) =>
    readFileSync(join(objects, name), 'utf8'),
  )
  expect(bytes.join()).not.toContain('comparison diff')
})
