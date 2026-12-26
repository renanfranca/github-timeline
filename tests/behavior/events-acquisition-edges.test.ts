import { expect, it } from 'vitest'
import { acquireEvents } from '../../scripts/timeline/synchronize'
import { json, pr, renan } from '../fixtures/public-activity'
import { commitHit, day, interval, pagedJson, pushEvent, syncRouteClient, watchEvent } from '../fixtures/sync-harness'

const eventsPage2 = 'https://api.github.com/users/renanfranca/events/public?per_page=100&page=2'

it('settles a fully expired 30-day Events window without making HTTP requests', async () => {
  const { client, calls } = syncRouteClient()

  const result = await acquireEvents(client, interval('2026-11-01', '2026-11-10'), undefined, Date.parse('2026-12-20T12:00:00Z'))

  expect(calls).toEqual([])
  expect(result.failed).toBe(false)
  expect(result.settled).toEqual([{ from: '2026-11-01', to: '2026-11-10' }])
  expect(result.coverage).toEqual([{
    source: 'rest-events', from: '2026-11-01', to: '2026-11-10',
    status: 'partial', reasons: ['events-missed-window', 'events-retention-limit'],
  }])
})

it('marks only the expired prefix of a partially retained Events window as missed', async () => {
  const { client } = syncRouteClient(url => {
    if (url.pathname.endsWith('/events/public')) return json([watchEvent('1', '2026-11-22T12:00:00Z')])
  })

  const result = await acquireEvents(client, interval('2026-11-19', '2026-11-22'), undefined, Date.parse('2026-12-20T12:00:00Z'))

  expect(result.failed).toBe(false)
  expect(result.events.map(e => e.localDate)).toEqual(['2026-11-22'])
  expect(result.settled).toEqual([{ from: '2026-11-19', to: '2026-11-22' }])
  expect(result.coverage.find(c => c.from === '2026-11-19' && c.to === '2026-11-20')).toMatchObject({
    status: 'partial', reasons: expect.arrayContaining(['events-missed-window']),
  })
  const recent = result.coverage.find(c => c.from === '2026-11-21' && c.to === '2026-11-22')
  expect(recent?.status).toBe('consulted')
  expect(recent?.reasons).not.toContain('events-missed-window')
})

it('stops pagination before period.from and continues when oldest item equals period.from', async () => {
  const now = Date.parse('2026-12-20T12:00:00Z')
  const early = syncRouteClient(url => {
    if (url.pathname.endsWith('/events/public')) {
      return pagedJson([watchEvent('1', '2026-12-17T15:00:00Z')], eventsPage2)
    }
  })
  const rEarly = await acquireEvents(early.client, interval('2026-12-18', '2026-12-19'), undefined, now)
  expect(rEarly.failed).toBe(false)
  expect(rEarly.settled).toEqual([{ from: '2026-12-18', to: '2026-12-19' }])
  expect(early.calls.filter(c => c.path.endsWith('/events/public'))).toHaveLength(1)

  const boundary = syncRouteClient((url, call) => {
    if (!url.pathname.endsWith('/events/public')) return undefined
    if (call.page === '1') return pagedJson([watchEvent('1', '2026-12-18T15:00:00Z')], eventsPage2)
    return json([watchEvent('2', '2026-12-18T10:00:00Z')])
  })
  const rBoundary = await acquireEvents(boundary.client, interval('2026-12-18', '2026-12-19'), undefined, now)
  expect(rBoundary.failed).toBe(false)
  expect(boundary.calls.filter(c => c.path.endsWith('/events/public'))).toHaveLength(2)
  expect(rBoundary.events).toHaveLength(2)
})

it('fails only the oldest reached day when a subsequent Events page returns empty', async () => {
  const { client } = syncRouteClient((url, call) => {
    if (!url.pathname.endsWith('/events/public')) return undefined
    if (call.page === '1') {
      return pagedJson([
        watchEvent('1', '2026-12-19T12:00:00Z'),
        watchEvent('2', '2026-12-18T12:00:00Z'),
      ], eventsPage2)
    }
    return json([])
  })

  const result = await acquireEvents(client, interval('2026-12-18', '2026-12-19'), undefined, Date.parse('2026-12-20T12:00:00Z'))

  expect(result.failed).toBe(true)
  expect(result.events).toHaveLength(2)
  expect(result.settled).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
  expect(result.coverage.find(c => c.from === '2026-12-19')?.status).toBe('consulted')
  expect(result.coverage.find(c => c.from === '2026-12-18')).toMatchObject({
    status: 'partial', reasons: expect.arrayContaining(['events-failed']),
  })
})

it('isolates an invalid Events item to its own day while settling valid sibling days', async () => {
  const { client } = syncRouteClient(url => {
    if (!url.pathname.endsWith('/events/public')) return undefined
    return json([
      {
        id: 'bad-id', type: 'PullRequestEvent', actor: renan, repo: { id: 42, name: 'example/project' },
        created_at: '2026-12-18T12:00:00Z', payload: { action: 'opened', number: 7, pull_request: pr },
      },
      watchEvent('200', '2026-12-19T12:00:00Z'),
    ])
  })

  const result = await acquireEvents(client, interval('2026-12-18', '2026-12-19'), undefined, Date.parse('2026-12-20T12:00:00Z'))

  expect(result.failed).toBe(true)
  expect(result.events.map(e => e.localDate)).toEqual(['2026-12-19'])
  expect(result.settled).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
  expect(result.coverage.find(c => c.from === '2026-12-18')).toMatchObject({
    status: 'partial', reasons: expect.arrayContaining(['unverified-resource']),
  })
  const capture = result.captures.find(c => c.identity === 'bad-id')
  expect(capture?.retryable).toBe(true)
  expect(capture?.gaps).toEqual(['unverified-resource'])
})

it('excludes inline PushEvent child commits at or after bounds.end', async () => {
  const { client } = syncRouteClient(url => {
    if (!url.pathname.endsWith('/events/public')) return undefined
    return json([pushEvent('300', '2026-12-19T23:00:00Z', {
      before: undefined,
      head: undefined,
      commits: [
        commitHit('a'.repeat(40), '2026-12-20T02:59:59Z'),
        commitHit('b'.repeat(40), '2026-12-20T03:00:00Z'),
      ],
    })])
  })

  const result = await acquireEvents(client, day('2026-12-19'), undefined, Date.parse('2026-12-20T12:00:00Z'))

  expect(result.failed).toBe(false)
  expect(result.events.map(e => e.id)).toContain('repo:42:commit:' + 'a'.repeat(40))
  expect(result.events.map(e => e.id)).not.toContain('repo:42:commit:' + 'b'.repeat(40))
  expect(result.events.some(e => e.type === 'push')).toBe(true)
})
