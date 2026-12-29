import { expect, it } from 'vitest'

import { synchronize } from '../../scripts/timeline/synchronize'
import {
  commitHit,
  day,
  pushEvent,
  syncRouteClient,
  syncStore,
} from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const tempRoot = temporaryRoots('timeline-sync-orch-')

const now = Date.parse('2026-12-20T12:00:00Z')

const push = pushEvent('501', '2026-12-19T12:00:00Z')

const childId = 'repo:42:commit:' + '2'.repeat(40)

// Synchronizes a day whose feed repeats a push that an earlier run stored.
async function repeatedPush(source: 'rest-events' | 'gharchive', retryable?: true) {
  const store = syncStore(tempRoot())
  store.update({
    captures: [
      {
        source,
        kind: 'original',
        identity: '501',
        day: '2026-12-19',
        capturedAt: '2026-12-19T13:00:00Z',
        events: [],
        record: push,
        retryable,
      },
    ],
  })
  const comparePath = `/repos/example/project/compare/${'1'.repeat(40)}...${'2'.repeat(40)}`
  const commits = [commitHit('2'.repeat(40), '2026-12-19T11:55:00Z')]
  const { client, calls } = syncRouteClient({
    '*/events/public': [push],
    [comparePath]: { status: 'ahead', total_commits: 1, commits },
  })
  const { failed, snapshot } = await synchronize(store, client, day('2026-12-19'), {
    now,
  })
  const compared = calls.some(({ path }) => path.includes('/compare/'))
  return { failed, compared, ids: snapshot.events.map(({ id }) => id) }
}

it('does not compare again a push that the feed already resolved', async () => {
  const { failed, compared } = await repeatedPush('rest-events')

  expect([failed, compared]).toEqual([false, false])
})

it.each([
  ['the feed left to resolve later', 'rest-events' as const, true as const],
  ['only the archive has', 'gharchive' as const, undefined],
])('compares a push that %s', async (_, source, retryable) => {
  const { failed, compared, ids } = await repeatedPush(source, retryable)

  expect([failed, compared]).toEqual([false, true])
  expect(ids).toContain(childId)
})
