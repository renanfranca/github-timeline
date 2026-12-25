import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { renan, repo, pr, json, legacySettled, migrateFromStorageVersion3 } from '../fixtures/public-activity'

it('retains all complete Search records from a legacy day even when more than twelve actions lack originals', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-legacy-complete-day-'))
  try {
    const { opening } = await import('../fixtures/activity')
    const now = Date.parse('2026-12-20T12:00:00Z')
    const store = new SnapshotStore(root)
    store.initialize()
    const events = Array.from({ length: 13 }, (_, index) => opening({
      id: 'repo:42:pr_opened:' + (index + 1), resource: { number: index + 1 }, url: 'https://github.com/example/project/pull/' + (index + 1),
      sourceRefs: [{ source: 'rest-search', id: 'pr_opened:' + (index + 1) }],
    }))
    const initial = store.update({ events, recentFrom: '2026-12-19', recentEligible: '2026-12-19', settled: legacySettled('2026-11-30') })
    const { recentThrough, collector } = migrateFromStorageVersion3(store, root, initial.manifest)
    const records = events.map((_, index) => ({ number: index + 1, user: renan, created_at: pr.created_at,
      title: 'Later title ' + index, repository_url: 'https://api.github.com/repos/example/project',
      pull_request: { html_url: 'https://github.com/example/project/pull/' + (index + 1) },
      body: 'Complete public description ' + index, labels: [{ name: 'bug', color: 'abcdef' }], nested: { values: [index, null, true] },
    }))
    const calls: string[] = []
    const client = new GitHubRest({ transport: async input => {
      const url = new URL(String(input))
      const query = url.searchParams.get('q') ?? url.pathname
      calls.push(query)
      if (url.pathname.startsWith('/search/')) {
        const items = query.includes('is:pr') && query.includes('created:') ? records : []
        return json({ total_count: items.length, incomplete_results: false, items })
      }
      throw new Error('Unexpected detail lookup')
    } })
    const config = { enabled: 'true', from: '2026-11-30' }
    const before = Date.now()
    const result = await synchronize(store, client, 'recent', {}, now, config)
    expect(result.failed).toBe(false)
    expect(calls).toHaveLength(4)
    expect(calls.every(query => query.includes('2026-11-30T03:00:00Z..2026-12-01T02:59:59Z'))).toBe(true)
    expect(result.snapshot.events).toEqual(initial.events)
    expect(Object.values(result.snapshot.manifest.legacySources)).toEqual(Array(13).fill('recovered'))
    expect(result.snapshot.sources.map(source => source.record)).toEqual(expect.arrayContaining(records))
    expect(new Set(result.snapshot.sources.map(source => source.digest)).size).toBe(13)
    expect(result.snapshot.sources.every(source => source.kind === 'later-recovery' && Date.parse(source.capturedAt) >= before && Date.parse(source.capturedAt) <= Date.now())).toBe(true)
    expect(result.snapshot.manifest.collector.settled).toEqual(collector.settled)
    expect(result.snapshot.manifest.recentThrough).toBe(recentThrough)
    const forbiddenCalls: string[] = []
    const restarted = await synchronize(new SnapshotStore(root), new GitHubRest({ transport: async input => {
      forbiddenCalls.push(String(input))
      throw new Error('Network forbidden')
    }, sleep: async () => {} }), 'recent', {}, now, config)
    expect(restarted.failed).toBe(false)
    expect(forbiddenCalls).toEqual([])
    expect(restarted.snapshot.sources).toEqual(result.snapshot.sources)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it.each([false, true])('keeps discoveries, removed originals and unresolved evidence from a settled legacy Search day (incomplete=%s)', async incomplete => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-legacy-discovery-'))
  try {
    const { opening } = await import('../fixtures/activity')
    const { readFileSync } = await import('node:fs')
    const store = new SnapshotStore(root)
    store.initialize()
    const initial = store.update({ events: [opening(), opening({
      id: 'repo:42:pr_opened:9', resource: { number: 9 }, url: 'https://github.com/example/project/pull/9',
      sourceRefs: [{ source: 'rest-search', id: 'pr_opened:9' }],
    })], recentFrom: '2026-12-19', recentEligible: '2026-12-19', settled: legacySettled('2026-11-30') })
    const { recentThrough, collector } = migrateFromStorageVersion3(store, root, initial.manifest)
    if (incomplete) store.remove('repo:42:pr_opened:9')
    let removedDuringQuery = incomplete
    const records = [7, 8, 9].map(number => ({ ...pr, number, title: 'Later title ' + number,
      repository_url: 'https://api.github.com/repos/example/project', html_url: 'https://github.com/example/project/pull/' + number,
      body: 'Full body ' + number, pull_request: { html_url: 'https://github.com/example/project/pull/' + number } }))
    const unresolved = { user: renan, created_at: pr.created_at, title: 'Missing stable resource identity', nested: { full: true } }
    const calls: string[] = []
    let broken = incomplete
    const client = () => new GitHubRest({ sleep: async () => {}, transport: async input => {
      const url = new URL(String(input))
      const query = url.searchParams.get('q') ?? url.pathname
      calls.push(query)
      if (url.pathname.startsWith('/search/')) {
        if (!removedDuringQuery) {
          new SnapshotStore(root).remove('repo:42:pr_opened:9')
          removedDuringQuery = true
        }
        const items = query.includes('is:pr') && query.includes('created:') ? [...records, ...(broken ? [unresolved] : [])] : []
        return json({ total_count: items.length, incomplete_results: false, items })
      }
      throw new Error('Unexpected detail request')
    } })
    const config = { enabled: 'true', from: '2026-11-30' }
    const now = Date.parse('2026-12-20T12:00:00Z')
    const result = await synchronize(store, client(), 'recent', {}, now, config)
    expect(result.failed).toBe(incomplete)
    expect(calls).toHaveLength(4)
    expect(result.snapshot.events.map(event => event.id).sort()).toEqual(['repo:42:pr_opened:7', 'repo:example/project:pr_opened:8'])
    expect(result.snapshot.events.find(event => event.id === 'repo:42:pr_opened:7')).toMatchObject({ subject: 'Add timeline', timestamp: pr.created_at })
    expect(result.snapshot.sources.map(source => source.record)).toEqual(expect.arrayContaining(records))
    if (incomplete) expect(result.snapshot.sources.find(source => source.record.title === unresolved.title)).toMatchObject({ record: unresolved, events: [], retryable: true, gaps: ['unverified-resource'] })
    expect(result.snapshot.manifest.collector.settled).toEqual(collector.settled)
    expect(result.snapshot.manifest.recentThrough).toBe(recentThrough)
    const restarted = new SnapshotStore(root)
    expect(restarted.rebuild().events).toEqual(result.snapshot.events)
    const exported = restarted.export({ from: '2026-11-30', to: '2026-11-30' })
    expect(exported.records.map(record => record.record)).toEqual(expect.arrayContaining(records.slice(0, 2)))
    expect(exported.records.map(record => record.record)).not.toContainEqual(records[2])
    const target = join(root, 'public')
    restarted.prepare(target)
    expect(JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf8')).months[0].count).toBe(2)
    calls.length = 0
    broken = false
    const retry = await synchronize(restarted, client(), 'recent', {}, now + 3600000, config)
    expect(retry.failed).toBe(false)
    expect(calls).toHaveLength(incomplete ? 4 : 0)
    expect(retry.snapshot.events).toEqual(result.snapshot.events)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('continues bounded complementary legacy resource lookups after a completed source consultation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-legacy-bounded-details-'))
  try {
    const { opening } = await import('../fixtures/activity')
    const store = new SnapshotStore(root)
    store.initialize()
    const events = Array.from({ length: 15 }, (_, index) => opening({
      id: 'repo:42:pr_opened:' + (index + 1), resource: { number: index + 1 },
      sourceRefs: [{ source: 'rest-search', id: 'pr_opened:' + (index + 1) }],
      url: 'https://github.com/example/project/pull/' + (index + 1),
    }))
    const initial = store.update({ events, recentFrom: '2026-12-19', recentEligible: '2026-12-19', settled: legacySettled('2026-11-30') })
    const { recentThrough, collector } = migrateFromStorageVersion3(store, root, initial.manifest)
    const record = { ...pr, number: 1, repository_url: 'https://api.github.com/repos/example/project', body: 'Complete Search record' }
    let transient = true
    const calls: string[] = []
    const client = () => new GitHubRest({ sleep: async () => {}, transport: async input => {
      const url = new URL(String(input))
      calls.push(url.pathname)
      if (url.pathname.startsWith('/search/')) {
        const query = url.searchParams.get('q') ?? ''
        const items = query.includes('is:pr') && query.includes('created:') ? [record] : []
        return json({ total_count: items.length, incomplete_results: false, items })
      }
      if (url.pathname === '/repos/example/project') return json(repo)
      const number = Number(url.pathname.split('/').at(-1))
      if (number === 10) return new Response(null, { status: 404 })
      if (number === 11 && transient) return new Response(null, { status: 503 })
      return json({ ...pr, number, body: 'Detail ' + number })
    } })
    const config = { enabled: 'true', from: '2026-11-30' }
    const now = Date.parse('2026-12-20T12:00:00Z')
    const first = await synchronize(store, client(), 'recent', {}, now, config)
    expect(first.failed).toBe(true)
    expect(calls.filter(path => path.startsWith('/search/'))).toHaveLength(4)
    const details = [...new Set(calls.filter(path => path.includes('/pulls/')))]
    expect(details).toHaveLength(12)
    expect(details).not.toContain('/repos/example/project/pulls/1')
    expect(first.snapshot.sources.map(source => source.record)).toContainEqual(record)
    expect(Object.values(first.snapshot.manifest.legacySources).filter(status => status === 'missing')).toHaveLength(3)
    transient = false
    calls.length = 0
    const second = await synchronize(new SnapshotStore(root), client(), 'recent', {}, now + 3600000, config)
    expect(second.failed).toBe(false)
    expect(calls.filter(path => path.startsWith('/search/'))).toEqual([])
    expect(calls.filter(path => path.includes('/pulls/'))).toHaveLength(3)
    expect(calls).toContain('/repos/example/project/pulls/11')
    expect(calls).not.toContain('/repos/example/project/pulls/10')
    expect(Object.values(second.snapshot.manifest.legacySources).sort()).toEqual([...Array(14).fill('recovered'), 'unavailable'])
    expect(second.snapshot.events).toEqual(initial.events)
    expect(second.snapshot.manifest.collector.settled).toEqual(collector.settled)
    expect(second.snapshot.manifest.recentThrough).toBe(recentThrough)
    calls.length = 0
    await synchronize(new SnapshotStore(root), client(), 'recent', {}, now + 7200000, config)
    expect(calls).toEqual([])
  } finally { rmSync(root, { recursive: true, force: true }) }
})
