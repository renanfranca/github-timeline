import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { parsePeriod } from '../../src/timeline/calendar'
import { renan, profile, repo, json, emptySearchClient } from '../fixtures/public-activity'

it('settles successful empty days independently and retries only pending daily work after cache loss', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-daily-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const calls: string[] = []
    let failSearch = true
    const client = () => new GitHubRest({ sleep: async () => {}, transport: async input => {
      const url = new URL(String(input))
      calls.push(url.searchParams.get('q') ?? url.pathname)
      if (url.pathname === '/users/renanfranca') return json(profile)
      if (url.pathname.endsWith('/events/public')) return json([])
      if (failSearch && url.pathname === '/search/commits') return new Response(null, { status: 503 })
      return json({ total_count: 0, incomplete_results: false, items: [] })
    } })
    const initial = await synchronize(store, client(), 'recent', { now: Date.parse('2026-12-20T12:00:00Z') })
    expect(initial.failed).toBe(true)
    expect(initial.snapshot.manifest.collector).toMatchObject({
      recentFrom: '2026-12-19', settled: { 'rest-events': [{ from: '2026-12-19', to: '2026-12-19' }] },
    })
    expect(initial.snapshot.manifest.collector.settled['rest-search']).toBeUndefined()
    failSearch = false
    calls.length = 0
    const recovered = await synchronize(new SnapshotStore(root), client(), 'recent', { now: Date.parse('2026-12-20T18:00:00Z') })
    expect(recovered.failed).toBe(false)
    expect(calls.some(call => call.includes('created:2026-12-19T03:00:00Z..2026-12-20T02:59:59Z'))).toBe(true)
    expect(calls.some(call => call.endsWith('/events/public'))).toBe(false)
    expect(recovered.snapshot.manifest.recentThrough).toBe('2026-12-19')
    calls.length = 0
    await synchronize(new SnapshotStore(root), client(), 'recent', { now: Date.parse('2026-12-20T19:00:00Z') })
    expect(calls).toEqual([])
    const next = await synchronize(store, client(), 'recent', { now: Date.parse('2026-12-21T12:00:00Z') })
    expect(next.snapshot.manifest.collector.settled['rest-search']).toEqual([{ from: '2026-12-19', to: '2026-12-20' }])
    expect(calls.filter(call => call.includes('created:')).every(call => call.includes('2026-12-20T03:00:00Z..2026-12-21T02:59:59Z'))).toBe(true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('collects the latest eligible day despite a failed day from the previous month', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-daily-priority-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    store.update({ recentFrom: '2026-12-31' })
    const queries: string[] = []
    let eventsRequests = 0
    let failOld = true
    const client = () => new GitHubRest({ sleep: async () => {}, transport: async input => {
      const url = new URL(String(input))
      if (url.pathname === '/users/renanfranca') return json(profile)
      if (url.pathname.endsWith('/events/public')) { eventsRequests++; return json([]) }
      const query = url.searchParams.get('q') ?? ''
      queries.push(query)
      if (failOld && query.includes('2026-12-31T03:00:00Z')) return new Response(null, { status: 503 })
      return json({ total_count: 0, incomplete_results: false, items: [] })
    } })

    const first = await synchronize(store, client(), 'recent', { now: Date.parse('2027-01-01T12:00:00Z') })
    expect(first.failed).toBe(true)
    queries.length = 0
    eventsRequests = 0
    const next = await synchronize(store, client(), 'recent', { now: Date.parse('2027-01-02T12:00:00Z') })
    expect(next.failed).toBe(true)
    expect(queries[0]).toContain('2027-01-01T03:00:00Z..2027-01-02T02:59:59Z')
    expect(queries.some(query => query.includes('2026-12-31T03:00:00Z..2027-01-01T02:59:59Z'))).toBe(true)
    expect(next.snapshot.manifest.collector.settled['rest-search']).toEqual([{ from: '2027-01-01', to: '2027-01-01' }])
    expect(eventsRequests).toBe(1)

    failOld = false
    queries.length = 0
    const recovered = await synchronize(store, client(), 'recent', { now: Date.parse('2027-01-03T12:00:00Z') })
    expect(recovered.failed).toBe(false)
    expect(queries[0]).toContain('2027-01-02T03:00:00Z..2027-01-03T02:59:59Z')
    expect(queries.some(query => query.includes('2026-12-31T03:00:00Z..2027-01-01T02:59:59Z'))).toBe(true)
    expect(recovered.snapshot.manifest.collector.settled['rest-search']).toEqual([{ from: '2026-12-31', to: '2027-01-02' }])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('reports unresolved conflicting official identity and leaves the affected day pending while preserving another successful source', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-identity-conflict-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const original = { id: '900', type: 'WatchEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-12-19T10:00:00Z', payload: { action: 'started' } }
    const client = (conflict: boolean) => new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return json(profile)
      if (path.endsWith('/events/public')) return json([conflict ? { ...original, created_at: '2026-12-20T10:00:00Z', repo: { id: 43, name: 'example/other' } } : original])
      if (path === '/repos/example/project') return json(repo)
      if (path === '/repos/example/other') return json({ ...repo, id: 43, full_name: 'example/other', html_url: 'https://github.com/example/other' })
      return json({ total_count: 0, incomplete_results: false, items: [] })
    } })
    await synchronize(store, client(false), parsePeriod(new URLSearchParams('date=2026-12-19'), ''), { now: Date.parse('2026-12-20T12:00:00Z') })
    store.update({ recentFrom: '2026-12-20' })

    const result = await synchronize(store, client(true), 'recent', { now: Date.parse('2026-12-21T18:00:00Z') })
    expect(result.failed).toBe(true)
    expect(result.snapshot.events.map(event => event.repository.id)).toEqual([42])
    expect(result.snapshot.manifest.gaps).toContain('Unresolved event identity conflict')
    expect(result.snapshot.manifest.collector.settled['rest-events']).toEqual([{ from: '2026-12-19', to: '2026-12-19' }])
    expect(result.snapshot.manifest.collector.settled['rest-search']).toEqual([{ from: '2026-12-19', to: '2026-12-20' }])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('persists the first eligible anchor before transport failure and recovers the earlier day on the next morning', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-first-day-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const failed = await synchronize(store, new GitHubRest({ sleep: async () => {}, transport: async () => new Response(null, { status: 503 }) }), 'recent', { now: Date.parse('2026-12-20T10:59:59Z') })
    expect(failed.failed).toBe(true)
    expect(failed.snapshot.manifest.collector.recentFrom).toBe('2026-12-18')
    expect(failed.snapshot.manifest.collector.settled).toEqual({})
    const queries: string[] = []
    const next = await synchronize(new SnapshotStore(root), emptySearchClient(queries), 'recent', { now: Date.parse('2026-12-21T12:00:00Z') })
    expect(next.failed).toBe(false)
    expect(queries).toHaveLength(8)
    expect(queries.slice(0, 4).every(query => query.includes('2026-12-20T03:00:00Z..2026-12-21T02:59:59Z'))).toBe(true)
    expect(queries.slice(4).every(query => query.includes('2026-12-18T03:00:00Z..2026-12-20T02:59:59Z'))).toBe(true)
    expect(next.snapshot.manifest.recentThrough).toBe('2026-12-20')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
