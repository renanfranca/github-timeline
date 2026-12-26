import { expect, it } from 'vitest'
import { synchronize } from '../../scripts/timeline/synchronize'
import { json, renan } from '../fixtures/public-activity'
import { temporaryRoots } from '../fixtures/temporary-roots'
import { day, interval, mergedPrHit, pagedJson, searchBody, syncRouteClient, syncStore, watchEvent } from '../fixtures/sync-harness'

const tempRoot = temporaryRoots('timeline-sync-meta-')
const t0 = '2026-12-20T10:00:00Z'
const t1 = '2026-12-20T12:00:00Z'

function clockedStore() {
  let current = t0
  const store = syncStore(tempRoot(), () => current)
  return { store, setClock: (value: string) => { current = value } }
}

it('advances manifest.lastUpdated only when a run records events or settled days', async () => {
  const allFail = clockedStore()
  allFail.store.update({ window: { from: null, through: '2026-12-17' } })
  allFail.setClock(t1)
  const rA = await synchronize(allFail.store, syncRouteClient(() => new Response(null, { status: 503 })).client, 'recent', { now: Date.parse(t1) })
  expect(rA.failed).toBe(true)
  expect(rA.snapshot.manifest.lastUpdated).toBe(t0)

  const histFail = clockedStore()
  histFail.store.update({
    recentFrom: '2026-12-19',
    window: { from: '2026-10-01', through: '2026-12-19' },
    settled: {
      'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }],
      'rest-search': [{ from: '2026-11-01', to: '2026-12-19' }],
    },
  })
  histFail.setClock(t1)
  const rB = await synchronize(
    histFail.store,
    syncRouteClient(url => url.pathname.startsWith('/search/') ? new Response(null, { status: 503 }) : undefined).client,
    'recent', { now: Date.parse(t1), config: { enabled: 'true', from: '2026-10-01' } },
  )
  expect(rB.failed).toBe(true)
  expect(rB.snapshot.manifest.lastUpdated).toBe(t0)

  const partialSettled = clockedStore()
  partialSettled.store.update({ recentFrom: '2026-12-19' })
  partialSettled.setClock(t1)
  const rC = await synchronize(
    partialSettled.store,
    syncRouteClient((url, call) => {
      if (url.pathname.endsWith('/events/public')) return new Response(null, { status: 503 })
      if (url.pathname === '/search/issues' && call.query.includes('is:merged')) {
        return json(searchBody([mergedPrHit('2026-12-18T12:00:00Z')]))
      }
      if (url.pathname === '/repos/example/project/pulls/7') return new Response(null, { status: 503 })
    }).client,
    interval('2026-12-18', '2026-12-19'), { now: Date.parse(t1) },
  )
  expect(rC.failed).toBe(true)
  expect(rC.snapshot.manifest.lastUpdated).toBe(t1)

  const partialEvents = clockedStore()
  partialEvents.store.update({ recentFrom: '2026-12-19' })
  partialEvents.setClock(t1)
  const rD = await synchronize(
    partialEvents.store,
    syncRouteClient((url, call) => {
      if (url.pathname.startsWith('/search/')) return new Response(null, { status: 503 })
      if (url.pathname.endsWith('/events/public') && call.page === '1') {
        return pagedJson(
          [watchEvent('1', '2026-12-19T12:00:00Z')],
          'https://api.github.com/users/renanfranca/events/public?per_page=100&page=2',
        )
      }
      if (url.pathname.endsWith('/events/public')) return new Response(null, { status: 503 })
    }).client,
    day('2026-12-19'), { now: Date.parse(t1) },
  )
  expect(rD.failed).toBe(true)
  expect(rD.snapshot.manifest.lastUpdated).toBe(t1)
})

it('scopes context repository refreshes strictly to repositories active on consulted days', async () => {
  const store = syncStore(tempRoot())
  const repos = [
    { id: 101, name: 'example/earlier', date: '2026-12-18', eventId: 'event:1' },
    { id: 102, name: 'example/consulted', date: '2026-12-19', eventId: 'event:2' },
    { id: 103, name: 'example/later', date: '2026-12-20', eventId: 'event:3' },
  ]
  store.update({
    events: repos.map(item => ({
      id: item.eventId, type: 'ref_created', timestamp: `${item.date}T12:00:00Z`, localDate: item.date,
      actor: renan, relationship: 'actor', repository: { id: item.id, name: item.name },
      resource: { kind: 'branch', ref: 'main' }, sourceRefs: [{ source: 'rest-events', id: item.eventId.slice(6) }],
      url: `https://github.com/${item.name}`, subject: 'main',
    })),
  })
  const { client, calls } = syncRouteClient(url => {
    const match = repos.find(item => url.pathname === '/repos/' + item.name)
    if (!match) return undefined
    return json({ id: match.id, full_name: match.name, private: false, visibility: 'public', html_url: `https://github.com/${match.name}` })
  })

  const result = await synchronize(store, client, day('2026-12-19'), { now: Date.parse('2026-12-21T12:00:00Z') })

  expect(result.failed).toBe(false)
  expect(result.context?.repositories.refreshed).toBe(1)
  expect(calls.filter(c => c.path.startsWith('/repos/')).map(c => c.path)).toEqual(['/repos/example/consulted'])
})

it('returns retryAt from rate limits and disables archiveManual when history is off', async () => {
  const now = Date.parse('2026-12-20T12:00:00Z')
  const limited = syncRouteClient(
    url => url.pathname === '/search/issues'
      ? new Response(null, { status: 429, headers: { 'retry-after': '300' } })
      : undefined,
    { token: 'test-token', now: () => now },
  )
  const rLimited = await synchronize(syncStore(tempRoot()), limited.client, day('2026-12-19'), { now })
  expect(rLimited.failed).toBe(true)
  expect(rLimited.state.retryAt).toBe(now + 300000)

  const automatic = syncRouteClient(undefined, { now: () => now })
  const rAuto = await synchronize(syncStore(tempRoot()), automatic.client, 'recent', { now, config: { enabled: 'false', from: '2026-01-01' } })
  expect(rAuto.failed).toBe(false)
  expect(rAuto.archiveManual).toBe(false)
  expect(rAuto.state.retryAt).toBeUndefined()
})
