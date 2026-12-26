import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { acquireEvents, synchronize } from '../../scripts/timeline/synchronize'
import { collectorStateSchema } from '../../scripts/timeline/collector-state'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { parsePeriod } from '../../src/timeline/calendar'
import { renan, profile, repo, json } from '../fixtures/public-activity'

it('follows Events pagination without conditional requests and honors polling deadlines', async () => {
  const period = parsePeriod(new URLSearchParams('from=2026-11-25&to=2026-11-30'), '')
  const calls: { page: string; etag: string | null }[] = []
  const event = { type: 'WatchEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-11-30T13:00:00Z', payload: { action: 'started' } }
  const client = new GitHubRest({ now: () => Date.parse('2026-11-30T15:00:00Z'), transport: async (input, options) => {
    const url = new URL(String(input))
    if (url.pathname === '/repos/example/project') return json(repo)
    const page = url.searchParams.get('page') ?? '1'
    const etag = new Headers(options?.headers).get('if-none-match')
    calls.push({ page, etag })
    const headers = new Headers({ etag: '"page-' + page + '"', 'x-poll-interval': '60' })
    if (page === '1') headers.set('link', '<https://api.github.com/user/6011616/events/public?per_page=100&page=2>; rel="next"')
    return etag ? new Response(null, { status: 304, headers }) : new Response(JSON.stringify([{ ...event, id: page }]), { headers })
  } })
  const first = await acquireEvents(client, period, undefined, Date.parse('2026-11-30T15:00:00Z'))
  expect(first.events).toHaveLength(2)
  expect(collectorStateSchema.safeParse({ poll: first.state }).success).toBe(true)
  const second = await acquireEvents(client, period, first.state, Date.parse('2026-11-30T15:02:00Z'))
  expect(second.events).toHaveLength(2)
  expect(second.failed).toBe(false)
  expect(calls).toEqual([{ page: '1', etag: null }, { page: '2', etag: null }, { page: '1', etag: null }, { page: '2', etag: null }])
})

it('recovers older and newer pending Events dates in one feed poll without processing the settled day between them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-disjoint-days-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    store.update({ recentFrom: '2026-12-19', settled: {
      'rest-events': [{ from: '2026-12-20', to: '2026-12-20' }],
      'rest-search': [{ from: '2026-12-19', to: '2026-12-21' }],
    } })
    const calls: string[] = []
    const client = new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      calls.push(path)
      if (path === '/users/renanfranca') return json(profile)
      if (path.endsWith('/events/public')) return json([21, 20, 19].map(day => ({
        id: String(day), type: 'WatchEvent', actor: renan, created_at: `2026-12-${day}T12:00:00Z`,
        repo: { id: day === 20 ? 43 : 42, name: day === 20 ? 'example/settled' : repo.full_name }, payload: { action: 'started' },
      })))
      if (path === '/repos/example/project') return json(repo)
      throw new Error('Closed day should not be processed')
    } })

    const result = await synchronize(store, client, 'recent', { now: Date.parse('2026-12-22T12:00:00Z') })
    expect(result.failed).toBe(false)
    expect(result.snapshot.events.map(event => event.localDate)).toEqual(['2026-12-21', '2026-12-19'])
    expect(result.snapshot.manifest.collector.settled['rest-events']).toEqual([{ from: '2026-12-19', to: '2026-12-21' }])
    expect(calls.filter(path => path.endsWith('/events/public'))).toHaveLength(1)
    expect(calls).not.toContain('/repos/example/settled')
    expect(calls.some(path => path.startsWith('/search/'))).toBe(false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('settles an Events capacity limitation only on the dates whose available feed does not reach their beginning', async () => {
  const period = parsePeriod(new URLSearchParams('from=2026-12-18&to=2026-12-19'), '')
  const now = Date.parse('2026-12-20T12:00:00Z')
  const run = (oldest: string) => {
    const requests: string[] = []
    const client = new GitHubRest({ now: () => now, transport: async input => {
      const url = new URL(String(input))
      if (url.pathname === '/repos/example/project') return json(repo)
      const page = Number(url.searchParams.get('page') ?? 1)
      requests.push(String(page))
      const rows = Array.from({ length: 100 }, (_, index) => ({
        id: String(page * 100 + index), type: 'WatchEvent', actor: renan, repo: { id: 42, name: 'example/project' },
        created_at: page === 3 && index === 99 ? oldest : '2026-12-19T12:00:00Z', payload: { action: 'started' },
      }))
      const headers = new Headers()
      if (page < 3) headers.set('link', '<https://api.github.com/users/renanfranca/events/public?per_page=100&page=' + (page + 1) + '>; rel="next"')
      return new Response(JSON.stringify(rows), { headers })
    } })
    return { result: acquireEvents(client, period, undefined, now), requests }
  }

  const limited = run('2026-12-18T12:00:00Z')
  const result = await limited.result
  expect(result.failed).toBe(false)
  expect(result.settled).toEqual([{ from: '2026-12-18', to: '2026-12-19' }])
  expect(result.coverage.map(record => [record.from, record.to, record.status])).toEqual([
    ['2026-12-18', '2026-12-18', 'partial'], ['2026-12-19', '2026-12-19', 'consulted'],
  ])
  expect(limited.requests).toEqual(['1', '2', '3'])

  const complete = await run('2026-12-17T23:59:00Z').result
  expect(complete.coverage.map(record => [record.from, record.to, record.status])).toEqual([
    ['2026-12-18', '2026-12-19', 'consulted'],
  ])
})

it('retains a failed Events page polling deadline and leaves unfinished days pending', async () => {
  const period = parsePeriod(new URLSearchParams('from=2026-12-18&to=2026-12-19'), '')
  const now = Date.parse('2026-12-20T12:00:00Z')
  let calls = 0
  const client = new GitHubRest({ now: () => now, sleep: async () => {}, transport: async () => {
    calls++
    return new Response(null, { status: 503, headers: { 'x-poll-interval': '120' } })
  } })
  const first = await acquireEvents(client, period, undefined, now)
  expect(first.failed).toBe(true)
  expect(first.settled).toEqual([])
  expect(first.state).toEqual({ nextPollAt: now + 120000 })
  const before = calls
  const deferred = await acquireEvents(client, period, first.state, now + 60000)
  expect(deferred.failed).toBe(true)
  expect(deferred.settled).toEqual([])
  expect(calls).toBe(before)
})
