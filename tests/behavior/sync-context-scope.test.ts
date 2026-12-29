import { expect, it } from 'vitest'

import { synchronize } from '../../scripts/timeline/synchronize'
import { publicRepo } from '../fixtures/context-github-fakes'
import { reply } from '../fixtures/github-routes'
import { renan } from '../fixtures/public-activity'
import { day, syncRouteClient, syncStore } from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const tempRoot = temporaryRoots('timeline-sync-meta-')

it('scopes context repository refreshes strictly to repositories active on consulted days', async () => {
  const store = syncStore(tempRoot())
  const repos = [
    { id: 101, name: 'example/earlier', date: '2026-12-18', eventId: 'event:1' },
    { id: 102, name: 'example/consulted', date: '2026-12-19', eventId: 'event:2' },
    { id: 103, name: 'example/later', date: '2026-12-20', eventId: 'event:3' },
  ]
  store.update({
    events: repos.map((item) => ({
      id: item.eventId,
      type: 'ref_created',
      timestamp: `${item.date}T12:00:00Z`,
      localDate: item.date,
      actor: renan,
      relationship: 'actor',
      repository: { id: item.id, name: item.name },
      resource: { kind: 'branch', ref: 'main' },
      sourceRefs: [{ source: 'rest-events', id: item.eventId.slice(6) }],
      url: `https://github.com/${item.name}`,
      subject: 'main',
    })),
  })
  const { client, calls } = syncRouteClient(
    Object.fromEntries(
      repos.map(({ id, name }) => ['/repos/' + name, publicRepo(id, name)]),
    ),
  )

  const result = await synchronize(store, client, day('2026-12-19'), {
    now: Date.parse('2026-12-21T12:00:00Z'),
  })

  expect(result.failed).toBe(false)
  expect(result.context?.repositories.refreshed).toBe(1)
  expect(calls.filter((c) => c.path.startsWith('/repos/')).map((c) => c.path)).toEqual([
    '/repos/example/consulted',
  ])
})

it('returns retryAt from rate limits and disables archiveManual when history is off', async () => {
  const now = Date.parse('2026-12-20T12:00:00Z')
  const limited = syncRouteClient(
    { '/search/issues': reply(429, { 'retry-after': '300' }) },
    { token: 'test-token', now: () => now },
  )
  const rLimited = await synchronize(
    syncStore(tempRoot()),
    limited.client,
    day('2026-12-19'),
    { now },
  )
  expect(rLimited.failed).toBe(true)
  expect(rLimited.state.retryAt).toBe(now + 300000)

  const automatic = syncRouteClient(undefined, { now: () => now })
  const rAuto = await synchronize(syncStore(tempRoot()), automatic.client, 'recent', {
    now,
    config: { enabled: 'false', from: '2026-01-01' },
  })
  expect(rAuto.failed).toBe(false)
  expect(rAuto.archiveManual).toBe(false)
  expect(rAuto.state.retryAt).toBeUndefined()
})
