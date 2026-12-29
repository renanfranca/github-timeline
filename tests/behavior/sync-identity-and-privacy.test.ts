import { expect, it } from 'vitest'
import {
  acquireEvents,
  acquireSearch,
  synchronize,
} from '../../scripts/timeline/synchronize'
import { maintainer, pr, profile, renan } from '../fixtures/public-activity'
import { temporaryRoots } from '../fixtures/temporary-roots'
import {
  commitHit,
  day,
  searchBody,
  syncRouteClient,
  syncStore,
  watchEvent,
} from '../fixtures/sync-harness'

const tempRoot = temporaryRoots('timeline-sync-identity-')

it.each([
  ['login', { ...profile, login: 'otheruser' }],
  ['id', { ...profile, id: 9999999 }],
  ['created_at', { ...profile, created_at: '2014-01-01T00:00:00Z' }],
])(
  'defers both lanes without querying feeds when account %s mismatches',
  async (_, mismatched) => {
    const store = syncStore(tempRoot())
    const { client, calls } = syncRouteClient({ '/users/renanfranca': mismatched })

    const result = await synchronize(store, client, day('2026-12-19'), {
      now: Date.parse('2026-12-20T12:00:00Z'),
    })

    expect(result.failed).toBe(true)
    expect(result.snapshot.events).toEqual([])
    expect(result.snapshot.manifest.collector.settled).toEqual({})
    const coverage =
      result.snapshot.manifest.months.find((m) => m.month === '2026-12')?.coverage ?? []
    expect(coverage).toEqual([
      {
        source: 'rest-events',
        from: '2026-12-19',
        to: '2026-12-19',
        status: 'deferred',
        reasons: ['identity-or-acquisition-failed'],
      },
      {
        source: 'rest-search',
        from: '2026-12-19',
        to: '2026-12-19',
        status: 'deferred',
        reasons: ['identity-or-acquisition-failed'],
      },
    ])
    expect(
      calls.some(
        (c) => c.path.startsWith('/search/') || c.path.endsWith('/events/public'),
      ),
    ).toBe(false)
  },
)

it('ignores explicitly private and non-subject Search hits without recording withheld captures', async () => {
  const { client, calls } = syncRouteClient({
    '/search/issues is:merged': searchBody(),
    '/search/issues is:pr': searchBody([
      {
        number: 1,
        user: renan,
        private: true,
        created_at: '2026-12-19T12:00:00Z',
        repository_url: 'https://api.github.com/repos/example/project',
        title: 'Private',
      },
      {
        number: 2,
        user: maintainer,
        created_at: '2026-12-19T12:00:00Z',
        repository_url: 'https://api.github.com/repos/example/project',
        title: 'Other',
      },
    ]),
    '/search/commits': searchBody([
      commitHit('a'.repeat(40), '2026-12-19T12:00:00Z', { author: maintainer }),
    ]),
  })

  const result = await acquireSearch(client, day('2026-12-19'))

  expect(result.failed).toBe(false)
  expect(result.events).toEqual([])
  expect(result.captures).toEqual([])
  expect(result.settled).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
  expect(calls.every((c) => c.path.startsWith('/search/'))).toBe(true)
})

it('ignores explicitly private and non-subject Events items without requesting repository details', async () => {
  const { client, calls } = syncRouteClient({
    '*/events/public': [
      watchEvent('101', '2026-12-19T12:00:00Z', { public: false }),
      watchEvent('102', '2026-12-19T12:05:00Z', { actor: maintainer, public: true }),
    ],
  })

  const result = await acquireEvents(
    client,
    day('2026-12-19'),
    undefined,
    Date.parse('2026-12-20T12:00:00Z'),
  )

  expect(result.failed).toBe(false)
  expect(result.events).toEqual([])
  expect(result.captures).toEqual([])
  expect(result.settled).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
  expect(calls.some((c) => c.path.startsWith('/repos/'))).toBe(false)
})

it('preserves stored historical subject while merging sourceRefs during re-synchronization', async () => {
  const store = syncStore(tempRoot())
  store.update({
    events: [
      {
        id: 'repo:42:pr_merged:7',
        type: 'pr_merged',
        timestamp: '2026-11-30T12:28:52Z',
        localDate: '2026-11-30',
        actor: maintainer,
        author: renan,
        relationship: 'accepted_pr',
        repository: { id: 42, name: 'example/project' },
        resource: { number: 7 },
        sourceRefs: [{ source: 'rest-events', id: '900' }],
        url: pr.html_url,
        subject: 'Original title',
      },
    ],
  })
  const { client } = syncRouteClient({
    '/search/issues is:merged': searchBody([
      {
        number: 7,
        user: renan,
        title: 'Renamed title',
        repository_url: 'https://api.github.com/repos/example/project',
        pull_request: {},
      },
    ]),
    '/repos/example/project/pulls/7': { ...pr, title: 'Renamed title' },
  })

  const result = await synchronize(store, client, day('2026-11-30'), {
    now: Date.parse('2026-12-01T12:00:00Z'),
  })

  expect(result.failed).toBe(false)
  expect(result.snapshot.events).toHaveLength(1)
  expect(result.snapshot.events[0].subject).toBe('Original title')
  expect(result.snapshot.events[0].sourceRefs).toEqual([
    { source: 'rest-events', id: '900' },
    { source: 'rest-search', id: 'pr_merged:7' },
  ])
})
