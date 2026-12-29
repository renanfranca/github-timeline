import { expect, it } from 'vitest'

import { acquireEvents } from '../../scripts/timeline/synchronize'
import { pr, renan } from '../fixtures/public-activity'
import {
  commitHit,
  day,
  interval,
  pagedJson,
  pushEvent,
  syncRouteClient,
  watchEvent,
} from '../fixtures/sync-harness'

const eventsPage2 =
  'https://api.github.com/users/renanfranca/events/public?per_page=100&page=2'

it('fails only the oldest reached day when a subsequent Events page returns empty', async () => {
  const { client } = syncRouteClient({
    '*/events/public page=1': pagedJson(
      [watchEvent('1', '2026-12-19T12:00:00Z'), watchEvent('2', '2026-12-18T12:00:00Z')],
      eventsPage2,
    ),
    '*/events/public page=2': [],
  })

  const result = await acquireEvents(
    client,
    interval('2026-12-18', '2026-12-19'),
    undefined,
    Date.parse('2026-12-20T12:00:00Z'),
  )

  expect(result.failed).toBe(true)
  expect(result.events).toHaveLength(2)
  expect(result.settled).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
  expect(result.coverage.find((c) => c.from === '2026-12-19')?.status).toBe('consulted')
  expect(result.coverage.find((c) => c.from === '2026-12-18')).toMatchObject({
    status: 'partial',
    reasons: expect.arrayContaining(['events-failed']),
  })
})

it('isolates an invalid Events item to its own day while settling valid sibling days', async () => {
  const { client } = syncRouteClient({
    '*/events/public': [
      {
        id: 'bad-id',
        type: 'PullRequestEvent',
        actor: renan,
        repo: { id: 42, name: 'example/project' },
        created_at: '2026-12-18T12:00:00Z',
        payload: { action: 'opened', number: 7, pull_request: pr },
      },
      watchEvent('200', '2026-12-19T12:00:00Z'),
    ],
  })

  const result = await acquireEvents(
    client,
    interval('2026-12-18', '2026-12-19'),
    undefined,
    Date.parse('2026-12-20T12:00:00Z'),
  )

  expect(result.failed).toBe(true)
  expect(result.events.map((e) => e.localDate)).toEqual(['2026-12-19'])
  expect(result.settled).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
  expect(result.coverage.find((c) => c.from === '2026-12-18')).toMatchObject({
    status: 'partial',
    reasons: expect.arrayContaining(['unverified-resource']),
  })
  const capture = result.captures.find((c) => c.identity === 'bad-id')
  expect(capture?.retryable).toBe(true)
  expect(capture?.gaps).toEqual(['unverified-resource'])
})

it('excludes inline PushEvent child commits at or after bounds.end', async () => {
  const { client } = syncRouteClient({
    '*/events/public': [
      pushEvent('300', '2026-12-19T23:00:00Z', {
        before: undefined,
        head: undefined,
        commits: [
          commitHit('a'.repeat(40), '2026-12-20T02:59:59Z'),
          commitHit('b'.repeat(40), '2026-12-20T03:00:00Z'),
        ],
      }),
    ],
  })

  const result = await acquireEvents(
    client,
    day('2026-12-19'),
    undefined,
    Date.parse('2026-12-20T12:00:00Z'),
  )

  expect(result.failed).toBe(false)
  expect(result.events.map((e) => e.id)).toContain('repo:42:commit:' + 'a'.repeat(40))
  expect(result.events.map((e) => e.id)).not.toContain('repo:42:commit:' + 'b'.repeat(40))
  expect(result.events.some((e) => e.type === 'push')).toBe(true)
})
