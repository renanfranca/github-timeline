import { expect, it } from 'vitest'

import { acquireEvents } from '../../scripts/timeline/synchronize'
import {
  interval,
  pagedJson,
  syncRouteClient,
  watchEvent,
} from '../fixtures/sync-harness'

const eventsPage2 =
  'https://api.github.com/users/renanfranca/events/public?per_page=100&page=2'

it('settles a fully expired 30-day Events window without making HTTP requests', async () => {
  const { client, calls } = syncRouteClient()

  const result = await acquireEvents(
    client,
    interval('2026-11-01', '2026-11-10'),
    undefined,
    Date.parse('2026-12-20T12:00:00Z'),
  )

  expect(calls).toEqual([])
  expect(result.failed).toBe(false)
  expect(result.settled).toEqual([{ from: '2026-11-01', to: '2026-11-10' }])
  expect(result.coverage).toEqual([
    {
      source: 'rest-events',
      from: '2026-11-01',
      to: '2026-11-10',
      status: 'partial',
      reasons: ['events-missed-window', 'events-retention-limit'],
    },
  ])
})

it('marks only the expired prefix of a partially retained Events window as missed', async () => {
  const { client } = syncRouteClient({
    '*/events/public': [watchEvent('1', '2026-11-22T12:00:00Z')],
  })

  const result = await acquireEvents(
    client,
    interval('2026-11-19', '2026-11-22'),
    undefined,
    Date.parse('2026-12-20T12:00:00Z'),
  )

  expect(result.failed).toBe(false)
  expect(result.events.map((e) => e.localDate)).toEqual(['2026-11-22'])
  expect(result.settled).toEqual([{ from: '2026-11-19', to: '2026-11-22' }])
  expect(
    result.coverage.find((c) => c.from === '2026-11-19' && c.to === '2026-11-20'),
  ).toMatchObject({
    status: 'partial',
    reasons: expect.arrayContaining(['events-missed-window']),
  })
  const recent = result.coverage.find(
    (c) => c.from === '2026-11-21' && c.to === '2026-11-22',
  )
  expect(recent?.status).toBe('consulted')
  expect(recent?.reasons).not.toContain('events-missed-window')
})

it('stops pagination before period.from and continues when oldest item equals period.from', async () => {
  const now = Date.parse('2026-12-20T12:00:00Z')
  const early = syncRouteClient({
    '*/events/public': pagedJson([watchEvent('1', '2026-12-17T15:00:00Z')], eventsPage2),
  })
  const rEarly = await acquireEvents(
    early.client,
    interval('2026-12-18', '2026-12-19'),
    undefined,
    now,
  )
  expect(rEarly.failed).toBe(false)
  expect(rEarly.settled).toEqual([{ from: '2026-12-18', to: '2026-12-19' }])
  expect(early.calls.filter((c) => c.path.endsWith('/events/public'))).toHaveLength(1)

  const boundary = syncRouteClient({
    '*/events/public page=1': pagedJson(
      [watchEvent('1', '2026-12-18T15:00:00Z')],
      eventsPage2,
    ),
    '*/events/public page=2': [watchEvent('2', '2026-12-18T10:00:00Z')],
  })
  const rBoundary = await acquireEvents(
    boundary.client,
    interval('2026-12-18', '2026-12-19'),
    undefined,
    now,
  )
  expect(rBoundary.failed).toBe(false)
  expect(boundary.calls.filter((c) => c.path.endsWith('/events/public'))).toHaveLength(2)
  expect(rBoundary.events).toHaveLength(2)
})
