import { expect, it } from 'vitest'

import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { json, renan } from '../fixtures/public-activity'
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
  [{ enabled: 'maybe' }, 'TIMELINE_HISTORY_ENABLED must be true or false'],
  [{ enabled: 'true' }, 'TIMELINE_HISTORY_FROM is required when history is enabled'],
])(
  'collects recent days without history when the settings are %o',
  async (config, error) => {
    const store = syncStore(tempRoot())

    const result = await synchronize(store, syncRouteClient().client, 'recent', {
      now,
      config,
    })

    expect(result.configError).toBe(error)
    expect([result.failed, result.archiveManual]).toEqual([false, false])
    expect(result.context).toBeDefined()
    expect(result.snapshot.manifest.collector.settled['rest-search']).toEqual([
      { from: '2026-12-19', to: '2026-12-19' },
    ])
  },
)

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
  const { client } = syncRouteClient((url) => {
    if (url.pathname.endsWith('/events/public')) return json([push])
    if (!url.pathname.includes('/compare/')) return undefined
    const commits = [commitHit(head, instant)]
    return json({ status: 'ahead', total_commits: 1, commits })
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
    syncRouteClient((url) => {
      if (url.pathname.endsWith('/events/public')) return json([closing(title)])
      if (!url.pathname.endsWith('/pulls/7')) return undefined
      return json({ number: 7, merged_at: null })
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

it('keeps the collected days when the context cannot be stored', async () => {
  class ContextlessStore extends SnapshotStore {
    override update(
      update: Parameters<SnapshotStore['update']>[0],
    ): ReturnType<SnapshotStore['update']> {
      if (!update.coverage) throw new Error('Context storage is unavailable')
      return super.update(update)
    }
  }
  const store = new ContextlessStore(tempRoot())
  store.initialize()
  const { client } = syncRouteClient((url) =>
    url.pathname.endsWith('/events/public')
      ? json([watchEvent('1', instant)])
      : undefined,
  )

  const result = await synchronize(store, client, day('2026-12-19'), { now })

  expect([result.failed, result.context]).toEqual([false, undefined])
  expect(result.snapshot.events.map((event) => event.id)).toEqual(['event:1'])
})

it('recovers the oldest missed days before the newer ones', async () => {
  const store = syncStore(tempRoot())
  const settled = [{ from: '2026-12-12', to: '2026-12-13' }]
  store.update({
    recentFrom: '2026-12-10',
    settled: { 'rest-events': settled, 'rest-search': settled },
  })

  const result = await synchronize(store, syncRouteClient().client, 'recent', { now })

  const recovered = [
    { from: '2026-12-10', to: '2026-12-13' },
    { from: '2026-12-19', to: '2026-12-19' },
  ]
  expect(result.snapshot.manifest.collector.settled).toEqual({
    'rest-events': recovered,
    'rest-search': recovered,
  })
})

it('waits for the moment the feed allowed before asking it again', async () => {
  const store = syncStore(tempRoot())
  const { client, calls } = syncRouteClient()
  const poll = { nextPollAt: now + 1 }

  const result = await synchronize(store, client, day('2026-12-19'), {
    now,
    state: { poll },
  })

  expect(calls.some((call) => call.path.endsWith('/events/public'))).toBe(false)
  expect([result.failed, result.state.poll]).toEqual([true, poll])
})

it('keeps an undated hit pending until its detail can be read', async () => {
  const store = syncStore(tempRoot())
  const hit = {
    number: 8,
    user: renan,
    title: 'Issue',
    repository_url: 'https://api.github.com/repos/example/project',
  }
  const respondingWith = (detail: () => Response): Parameters<typeof synchronize>[1] =>
    syncRouteClient((url, call) => {
      if (url.pathname === '/repos/example/project/issues/8') return detail()
      return call.query.includes('is:issue') ? json(searchBody([hit])) : undefined
    }).client
  const unreadable = respondingWith(() => new Response(null, { status: 404 }))
  const readable = respondingWith(() => json({ ...hit, created_at: instant }))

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
