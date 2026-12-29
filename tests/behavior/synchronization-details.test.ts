import { expect, it } from 'vitest'

import { synchronize } from '../../scripts/timeline/synchronize'
import { reply } from '../fixtures/github-routes'
import { renan } from '../fixtures/public-activity'
import {
  commitHit,
  day,
  pushEvent,
  searchBody,
  syncRouteClient,
  syncStore,
  watchEvent,
} from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const tempRoot = temporaryRoots('timeline-sync-outcomes-')

const now = Date.parse('2026-12-20T12:00:00Z')

const instant = '2026-12-19T12:00:00Z'

it.each([
  ['a complementary record', { kind: 'detail' as const }],
  ['a record that is not a push', { record: watchEvent('501', instant) }],
])('compares a push that shares its number with %s', async (_, stored) => {
  const push = pushEvent('501', instant)
  const store = syncStore(tempRoot())
  store.update({
    captures: [
      {
        source: 'rest-events',
        kind: 'original',
        identity: '501',
        day: '2026-12-19',
        capturedAt: '2026-12-19T13:00:00Z',
        events: [],
        record: push,
        ...stored,
      },
    ],
  })
  const head = '2'.repeat(40)
  const commits = [commitHit(head, instant)]
  const { client } = syncRouteClient({
    '*/events/public': [push],
    '/repos/example/project/compare/*': { status: 'ahead', total_commits: 1, commits },
  })

  const { snapshot } = await synchronize(store, client, day('2026-12-19'), { now })

  expect(snapshot.events.map((event) => event.id)).toContain('repo:42:commit:' + head)
})

it('keeps the published text of a closing that only its detail explains', async () => {
  const store = syncStore(tempRoot())
  const closing = (title: string): unknown =>
    watchEvent('800', instant, {
      type: 'PullRequestEvent',
      payload: { action: 'closed', number: 7, pull_request: { title, user: renan } },
    })
  const clientFor = (title: string): ReturnType<typeof syncRouteClient>['client'] =>
    syncRouteClient({
      '*/events/public': [closing(title)],
      '*/pulls/7': { number: 7, merged_at: null },
    }).client
  await synchronize(store, clientFor('First title'), day('2026-12-19'), { now })

  const { snapshot } = await synchronize(
    store,
    clientFor('Second title'),
    day('2026-12-19'),
    { now },
  )

  expect(snapshot.events.map((event) => [event.type, event.subject])).toEqual([
    ['pr_closed', 'First title'],
  ])
})

it('keeps an undated hit pending until its detail can be read', async () => {
  const store = syncStore(tempRoot())
  const hit = {
    number: 8,
    user: renan,
    title: 'Issue',
    repository_url: 'https://api.github.com/repos/example/project',
  }
  const respondingWith = (detail: unknown): Parameters<typeof synchronize>[1] =>
    syncRouteClient({
      '/repos/example/project/issues/8': detail,
      '/search/issues is:issue': searchBody([hit]),
    }).client
  const unreadable = respondingWith(reply(404))
  const readable = respondingWith({ ...hit, created_at: instant })

  const pending = await synchronize(store, unreadable, day('2026-12-19'), { now })
  const resolved = await synchronize(store, readable, day('2026-12-19'), { now })

  expect([pending.failed, pending.snapshot.events]).toEqual([true, []])
  expect(pending.snapshot.sources).toContainEqual(
    expect.objectContaining({
      dateUnknown: true,
      actionRange: { from: '2026-12-19', to: '2026-12-19' },
    }),
  )
  expect(pending.snapshot.manifest.collector.settled['rest-search']).toBeUndefined()
  expect(resolved.failed).toBe(false)
  expect(resolved.snapshot.events.map((event) => event.id)).toEqual([
    'repo:42:issue_opened:8',
  ])
})
