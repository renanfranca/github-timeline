import { expect, it } from 'vitest'

import { synchronize } from '../../scripts/timeline/synchronize'
import { reply } from '../fixtures/github-routes'
import {
  day,
  interval,
  mergedPrHit,
  pagedJson,
  searchBody,
  syncRouteClient,
  syncStore,
  watchEvent,
} from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const tempRoot = temporaryRoots('timeline-sync-meta-')

const t0 = '2026-12-20T10:00:00Z'

const t1 = '2026-12-20T12:00:00Z'

function clockedStore() {
  let current = t0
  const store = syncStore(tempRoot(), () => current)
  return {
    store,
    setClock: (value: string) => {
      current = value
    },
  }
}

const recovering = {
  recentFrom: '2026-12-19',
  settled: {
    'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }],
    'rest-search': [{ from: '2026-11-01', to: '2026-12-19' }],
  },
}

it.each([
  {
    failure: 'recent days',
    update: { window: { from: null, through: '2026-12-17' } },
    routes: { '*': reply(503) },
  },
  {
    failure: 'history',
    update: { ...recovering, window: { from: '2026-10-01', through: '2026-12-19' } },
    routes: { '/search/*': reply(503) },
    config: { enabled: 'true', from: '2026-10-01' },
  },
])(
  'keeps manifest.lastUpdated when a run cannot collect $failure',
  async ({ update, routes, config }) => {
    const { store, setClock } = clockedStore()
    store.update(update)
    setClock(t1)

    const { client } = syncRouteClient(routes)
    const { failed, snapshot } = await synchronize(store, client, 'recent', {
      now: Date.parse(t1),
      config,
    })

    expect(failed).toBe(true)
    expect(snapshot.manifest.lastUpdated).toBe(t0)
  },
)

it.each([
  [
    'settled days',
    interval('2026-12-18', '2026-12-19'),
    {
      '*/events/public': reply(503),
      '/search/issues is:merged': searchBody([mergedPrHit('2026-12-18T12:00:00Z')]),
      '/repos/example/project/pulls/7': reply(503),
    },
  ],
  [
    'events',
    day('2026-12-19'),
    {
      '/search/*': reply(503),
      '*/events/public page=1': pagedJson(
        [watchEvent('1', '2026-12-19T12:00:00Z')],
        'https://api.github.com/users/renanfranca/events/public?per_page=100&page=2',
      ),
      '*/events/public': reply(503),
    },
  ],
])(
  'advances manifest.lastUpdated when a run that fails records %s',
  async (_, period, routes) => {
    const { store, setClock } = clockedStore()
    store.update({ recentFrom: '2026-12-19' })
    setClock(t1)

    const { client } = syncRouteClient(routes)
    const { failed, snapshot } = await synchronize(store, client, period, {
      now: Date.parse(t1),
    })

    expect(failed).toBe(true)
    expect(snapshot.manifest.lastUpdated).toBe(t1)
  },
)
