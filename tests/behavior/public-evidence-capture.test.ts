import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { parsePeriod } from '../../src/timeline/calendar'
import { renan, profile, json } from '../fixtures/public-activity'

it('captures a historically public action with its complete original record without current repository access', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-original-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const raw = { id: '990', type: 'IssuesEvent', actor: renan, repo: { id: 42, name: 'example/project' },
      created_at: '2026-12-19T12:00:00Z', public: true,
      payload: { action: 'opened', issue: { number: 8, user: renan, title: 'Contact public@example.test', body: 'Original description', labels: [{ name: 'help' }] } } }
    const client = new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return json(profile)
      if (path.endsWith('/events/public')) return json([raw])
      if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      throw new Error('Unexpected detail request')
    }, sleep: async () => {} })

    const result = await synchronize(store, client, 'recent', { now: Date.parse('2026-12-20T12:00:00Z') })
    expect(result.failed).toBe(false)
    expect(result.snapshot.events.map(event => event.subject)).toEqual(['Contact public@example.test'])
    expect(result.snapshot.sources.map(source => source.record)).toEqual([raw])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('preserves original numeric precision in public evidence while processing other valid records', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-precision-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const raw = { id: '990', type: 'WatchEvent', actor: renan, repo: { id: 42, name: 'example/project' },
      created_at: '2026-12-19T12:00:00Z', payload: { action: 'started' } }
    const exact = JSON.stringify(raw).replace('"action":"started"', '"action":"started","large":9007199254740993,"fraction":0.123456789012345678901,"__proto__":{"value":true}')
    const client = new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return json(profile)
      if (path.endsWith('/events/public')) return new Response('[' + exact + ',' + JSON.stringify({ ...raw, id: '991' }) + ']')
      if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      return new Response(null, { status: 404 })
    } })
    const result = await synchronize(store, client, 'recent', { now: Date.parse('2026-12-20T12:00:00Z') })
    expect(result.failed).toBe(false)
    expect(result.snapshot.events).toHaveLength(2)
    const source = result.snapshot.sources.find(capture => capture.identity === '990')!
    const { readFileSync } = await import('node:fs')
    const bytes = readFileSync(join(root, 'source-objects', source.digest + '.json'), 'utf8')
    expect(bytes).toContain('9007199254740993')
    expect(bytes).toContain('0.123456789012345678901')
    expect(bytes).toContain('"__proto__"')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('settles a public action with a factual fallback after anonymous optional detail fails', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-fallback-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const raw = { id: '990', type: 'IssuesEvent', actor: renan, repo: { id: 42, name: 'example/project' },
      created_at: '2026-12-19T12:00:00Z', payload: { action: 'opened', issue: { number: 8 } } }
    const calls: string[] = []
    const client = () => new GitHubRest({ token: 'fixture-token', transport: async (input, init) => {
      const path = new URL(String(input)).pathname
      calls.push(path)
      if (path === '/users/renanfranca') return json(profile)
      if (path.endsWith('/events/public')) return json([raw])
      if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      expect(new Headers(init?.headers).has('authorization')).toBe(false)
      return new Response(null, { status: 429, headers: { 'retry-after': '3600' } })
    } })
    const now = Date.parse('2026-12-20T12:00:00Z')
    const result = await synchronize(store, client(), 'recent', { now })
    expect(result.failed).toBe(false)
    expect(result.snapshot.events[0].subject).toBe('Issue #8')
    expect(result.snapshot.manifest.months[0].coverage.some(coverage => coverage.reasons.includes('optional-detail-unavailable'))).toBe(true)
    expect(result.snapshot.sources.map(source => source.record)).toEqual([raw])
    expect(result.context).toMatchObject({ captured: 0, pending: 1 })
    calls.length = 0
    const retry = await synchronize(new SnapshotStore(root), client(), 'recent', { now })
    expect(calls).toEqual(['/repos/example/project'])
    expect(retry.context).toMatchObject({ pending: 1 })
    expect(retry.snapshot.sources.map(source => source.record)).toEqual([raw])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('reports a conflicting repeatable transition even when the two records claim the same official occurrence', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-transition-conflict-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const raw = { id: '800', type: 'IssuesEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-12-19T12:00:00Z',
      payload: { action: 'closed', issue: { number: 8, title: 'Issue 8' } } }
    const conflict = { ...raw, payload: { ...raw.payload, issue: { number: 9, title: 'Issue 9' } } }
    const client = (record: unknown) => new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return json(profile)
      if (path.endsWith('/events/public')) return json([record])
      if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      throw new Error('Unexpected detail request')
    } })
    const period = parsePeriod(new URLSearchParams('date=2026-12-19'), '')
    const now = Date.parse('2026-12-20T12:00:00Z')
    const first = await synchronize(store, client(raw), period, { now })
    expect(first.failed).toBe(false)
    const result = await synchronize(new SnapshotStore(root), client(conflict), period, { now })
    expect(result.failed).toBe(true)
    expect(result.snapshot.events).toEqual(first.snapshot.events)
    expect(result.snapshot.sources.map(source => source.record)).toEqual(expect.arrayContaining([raw, conflict]))
    expect(result.snapshot.sources.find(source => (source.record.payload as { issue: { number: number } }).issue.number === 9))
      .toMatchObject({ events: [], retryable: true })
  } finally { rmSync(root, { recursive: true, force: true }) }
})
