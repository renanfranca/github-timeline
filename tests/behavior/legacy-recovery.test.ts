import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { normalizeEvent } from '../../scripts/timeline/normalize'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { renan, repo, pr, json, legacySettled, migrateFromStorageVersion3 } from '../fixtures/public-activity'

it('recovers legacy evidence only with enabled history and persists later public observations separately from settled days', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-legacy-original-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const legacy = await normalizeEvent(new GitHubRest({ transport: async () => json(pr) }), {
      id: '901', type: 'PullRequestEvent', actor: renan, repo: { id: 42, name: 'example/project' },
      created_at: pr.created_at, payload: { action: 'opened', pull_request: pr },
    }, 'gharchive')
    const baseline = store.update({ events: legacy.events, recentFrom: '2026-12-19', settled: legacySettled('2026-11-30') })
    migrateFromStorageVersion3(store, root, baseline.manifest)
    const calls: string[] = []
    const client = () => new GitHubRest({ transport: async (input, init) => {
      const path = new URL(String(input)).pathname
      calls.push(path)
      if (path.endsWith('/events/public')) return json([])
      if (path.startsWith('/repos/')) expect(new Headers(init?.headers).has('authorization')).toBe(false)
      if (path === '/repos/example/project') return json(repo)
      if (path === '/repos/example/project/pulls/7') return json({ ...pr, body: 'Later public observation' })
      if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      return new Response(null, { status: 404 })
    }, token: 'test-token' })
    const now = Date.parse('2026-12-20T12:00:00Z')
    await synchronize(store, client(), 'recent', {}, now, { enabled: 'false' })
    expect(calls).toEqual([])
    const recovered = await synchronize(store, client(), 'recent', {}, now, { enabled: 'true', from: '2026-11-30' })
    expect(recovered.failed).toBe(false)
    expect(recovered.snapshot.events).toEqual(baseline.events)
    expect(recovered.snapshot.manifest.collector.settled).toEqual(baseline.manifest.collector.settled)
    expect(recovered.snapshot.sources.some(source => source.kind === 'later-recovery' && source.record.body === 'Later public observation')).toBe(true)
    expect(Object.values(recovered.snapshot.manifest.legacySources)).toEqual(['recovered'])
    calls.length = 0
    await synchronize(new SnapshotStore(root), client(), 'recent', {}, now, { enabled: 'true', from: '2026-11-30' })
    expect(calls).toEqual([])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('records terminal legacy gaps, retries transient failures and preserves other recovered evidence after restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-legacy-gaps-'))
  try {
    const { opening } = await import('../fixtures/activity')
    const store = new SnapshotStore(root)
    store.initialize()
    const events = [8, 9, 10].map(number => opening({
      id: 'repo:42:pr_opened:' + number, resource: { number }, url: 'https://github.com/example/project/pull/' + number,
      sourceRefs: [{ source: 'rest-search', id: 'pr_opened:' + number }],
    }))
    const initial = store.update({ events, recentFrom: '2026-12-19', settled: legacySettled('2026-11-30') })
    migrateFromStorageVersion3(store, root, initial.manifest)
    let unavailable = true
    const calls: string[] = []
    const client = () => new GitHubRest({ sleep: async () => {}, transport: async input => {
      const path = new URL(String(input)).pathname
      calls.push(path)
      if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      if (path === '/repos/example/project') return json(repo)
      if (path.endsWith('/pulls/8')) return new Response(null, { status: 404 })
      if (path.endsWith('/pulls/9') && unavailable) return new Response(null, { status: 503 })
      if (path.endsWith('/pulls/10') || path.endsWith('/pulls/9')) return json({ ...pr, number: Number(path.split('/').at(-1)) })
      return new Response(null, { status: 404 })
    } })
    const config = { enabled: 'true', from: '2026-11-30' }
    const now = Date.parse('2026-12-20T12:00:00Z')
    const first = await synchronize(store, client(), 'recent', {}, now, config)
    expect(first.failed).toBe(true)
    expect(first.snapshot.events).toEqual(initial.events)
    expect(Object.values(first.snapshot.manifest.legacySources).sort()).toEqual(['missing', 'recovered', 'unavailable'])
    unavailable = false
    calls.length = 0
    const second = await synchronize(new SnapshotStore(root), client(), 'recent', {}, now + 3600000, config)
    expect(second.failed).toBe(false)
    expect(second.snapshot.events).toEqual(initial.events)
    expect(Object.values(second.snapshot.manifest.legacySources).sort()).toEqual(['recovered', 'recovered', 'unavailable'])
    expect(calls.filter(path => path.includes('/pulls/'))).toEqual(['/repos/example/project/pulls/9'])
    calls.length = 0
    await synchronize(store, client(), 'recent', {}, now + 7200000, config)
    expect(calls).toEqual([])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('retains all relevant Events recovery records and their eligible older child actions without reopening settled days', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-legacy-feed-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const star = { id: '901', type: 'WatchEvent', actor: renan, repo: { id: 42, name: 'example/project' },
      created_at: '2026-11-30T13:00:00Z', payload: { action: 'started', nested: { public: true } } }
    const legacy = await normalizeEvent(new GitHubRest({ transport: async () => { throw new Error('Network forbidden') } }), star, 'gharchive')
    const initial = store.update({ events: legacy.events, recentFrom: '2026-12-19', recentEligible: '2026-12-19', settled: legacySettled('2026-11-29') })
    const { recentThrough, collector } = migrateFromStorageVersion3(store, root, initial.manifest)
    const commit = (sha: string, date: string) => ({ sha, author: renan, commit: { author: { date }, message: 'Original commit', nested: [1, 2] } })
    const push = { ...star, id: '902', type: 'PushEvent', payload: { ref: 'refs/heads/main', commits: [
      commit('a'.repeat(40), '2026-11-29T12:00:00Z'),
      commit('b'.repeat(40), '2026-11-28T12:00:00Z'),
    ] } }
    const calls: string[] = []
    const client = () => new GitHubRest({ sleep: async () => {}, transport: async input => {
      const path = new URL(String(input)).pathname
      calls.push(path)
      if (path.endsWith('/events/public')) return new Response(JSON.stringify([star, push]), { headers: { 'x-poll-interval': '3600' } })
      throw new Error('Unexpected lookup')
    } })
    const config = { enabled: 'true', from: '2026-11-29' }
    const now = Date.parse('2026-12-20T12:00:00Z')
    const deferred = await synchronize(store, client(), 'recent', { poll: { nextPollAt: now + 1000 } }, now, config)
    expect(deferred.snapshot.sources).toEqual([])
    expect(calls).toEqual([])
    const recovered = await synchronize(new SnapshotStore(root), client(), 'recent', {}, now + 2000, config)
    expect(recovered.failed).toBe(false)
    expect(calls).toEqual(['/users/renanfranca/events/public'])
    expect(recovered.snapshot.events.map(event => event.id).sort()).toEqual(['event:901', 'event:902', 'repo:42:commit:' + 'a'.repeat(40)])
    expect(recovered.snapshot.events.find(event => event.type === 'commit')?.localDate).toBe('2026-11-29')
    expect(recovered.snapshot.sources.map(source => source.record)).toEqual(expect.arrayContaining([star, push]))
    expect(Object.values(recovered.snapshot.manifest.legacySources)).toEqual(['recovered'])
    expect(recovered.snapshot.manifest.collector.settled).toEqual(collector.settled)
    expect(recovered.snapshot.manifest.recentThrough).toBe(recentThrough)
    expect(new SnapshotStore(root).rebuild().events).toEqual(recovered.snapshot.events)
    calls.length = 0
    await synchronize(new SnapshotStore(root), client(), 'recent', {}, now + 3600000, config)
    expect(calls).toEqual([])
  } finally { rmSync(root, { recursive: true, force: true }) }
})
