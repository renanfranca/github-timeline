import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { parsePeriod } from '../../src/timeline/calendar'
import { renan, profile, json } from '../fixtures/public-activity'

it.each(['together', 'search-first', 'events-first'])('reconciles an issue with unavailable repository metadata (%s)', async order => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-provisional-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const timestamp = '2026-12-19T12:00:00Z'
    const hit = { number: 8, user: renan, title: 'Search title', created_at: timestamp, repository_url: 'https://api.github.com/repos/example/project', body: 'Original search body' }
    const raw = { id: '800', type: 'IssuesEvent', actor: renan, repo: { id: 42, name: 'Example/Project' }, created_at: timestamp,
      payload: { action: 'opened', issue: { number: 8, title: 'Events title', created_at: timestamp, body: 'Original feed body' } } }
    const calls: string[] = []
    const client = (search: boolean, events: boolean) => new GitHubRest({ token: 'fixture-token', transport: async (input, init) => {
      const url = new URL(String(input))
      calls.push(url.pathname)
      if (url.pathname === '/users/renanfranca') return json(profile)
      if (url.pathname.endsWith('/events/public')) return json(events ? [raw] : [])
      if (url.pathname.startsWith('/search/')) {
        const items = search && url.searchParams.get('q')?.includes('is:issue') ? [hit] : []
        return json({ total_count: items.length, incomplete_results: false, items })
      }
      expect(new Headers(init?.headers).has('authorization')).toBe(false)
      return new Response(null, { status: 429, headers: { 'retry-after': '3600' } })
    } })
    const now = Date.parse('2026-12-20T12:00:00Z')
    const period = parsePeriod(new URLSearchParams('date=2026-12-19'), '')
    const first = await synchronize(store, client(order !== 'events-first', order !== 'search-first'), 'recent', {}, now)
    expect(first.failed).toBe(false)
    if (order !== 'events-first') expect(calls).toContain('/repos/example/project')
    const result = order === 'together' ? first : await synchronize(new SnapshotStore(root), client(order === 'events-first', order === 'search-first'), period, {}, now)
    expect(result.failed).toBe(false)
    expect(result.snapshot.events).toHaveLength(1)
    expect(result.snapshot.events[0]).toMatchObject({ id: 'repo:42:issue_opened:8', subject: order === 'events-first' ? 'Events title' : 'Search title', timestamp,
      sourceRefs: [{ source: 'rest-events', id: '800' }, { source: 'rest-search', id: 'issue_opened:8' }] })
    expect(result.snapshot.sources.map(capture => capture.record)).toEqual(expect.arrayContaining([hit, raw]))
    expect(result.snapshot.sources).toHaveLength(2)
    const restarted = new SnapshotStore(root)
    expect(restarted.rebuild().events).toEqual(result.snapshot.events)
    expect(restarted.export({ from: period.from, to: period.to }).records.every(record => record.provenance.every(value =>
      (value as { logicalIds: string[] }).logicalIds.includes('repo:42:issue_opened:8')))).toBe(true)
    const target = join(root, 'public')
    restarted.prepare(target)
    const { readFileSync } = await import('node:fs')
    expect(JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf8')).months[0].count).toBe(1)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it.each(['search-first', 'events-first'])('keeps removed provisional or numeric issues excluded across source replay (%s)', async order => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-provisional-removal-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const timestamp = '2026-12-19T12:00:00Z'
    const hit = { number: 8, user: renan, title: 'Removed issue', created_at: timestamp, repository_url: 'https://api.github.com/repos/example/project' }
    const raw = { id: '800', type: 'IssuesEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: timestamp,
      payload: { action: 'opened', issue: { number: 8, title: 'Removed issue', created_at: timestamp } } }
    const other = { ...raw, id: '801', payload: { ...raw.payload, issue: { ...raw.payload.issue, number: 9, title: 'Other issue' } } }
    const reusedName = { ...raw, id: '802', repo: { ...raw.repo, id: 43 }, created_at: '2026-12-19T13:00:00Z',
      payload: { ...raw.payload, issue: { ...raw.payload.issue, title: 'Different repository', created_at: '2026-12-19T13:00:00Z' } } }
    const client = (search: boolean, events: unknown[]) => new GitHubRest({ token: 'fixture-token', transport: async input => {
      const url = new URL(String(input))
      if (url.pathname === '/users/renanfranca') return json(profile)
      if (url.pathname.endsWith('/events/public')) return json(events)
      if (url.pathname.startsWith('/search/')) {
        const items = search && url.searchParams.get('q')?.includes('is:issue') ? [hit] : []
        return json({ total_count: items.length, incomplete_results: false, items })
      }
      return new Response(null, { status: 429, headers: { 'retry-after': '3600' } })
    } })
    const now = Date.parse('2026-12-20T12:00:00Z')
    const period = parsePeriod(new URLSearchParams('date=2026-12-19'), '')
    const first = await synchronize(store, client(order === 'search-first', order === 'events-first' ? [raw] : []), 'recent', {}, now)
    expect(first.failed).toBe(false)
    expect(first.snapshot.events).toHaveLength(1)
    const removed = first.snapshot.events[0].id
    expect(removed).toBe(order === 'search-first' ? 'repo:example/project:issue_opened:8' : 'repo:42:issue_opened:8')
    store.remove(removed)

    const replay = await synchronize(new SnapshotStore(root), client(order === 'events-first', order === 'search-first' ? [raw, other, reusedName] : [other, reusedName]), period, {}, now)
    expect(replay.failed).toBe(false)
    const restarted = new SnapshotStore(root)
    const expected = ['repo:42:issue_opened:9', 'repo:43:issue_opened:8']
    expect(restarted.rebuild().events.map(event => event.id).sort()).toEqual(expected)
    expect(restarted.remove(removed).events.map(event => event.id).sort()).toEqual(expected)
    expect(restarted.validate().sources.map(source => source.record)).toEqual(expect.arrayContaining([hit, raw, other, reusedName]))
    const exported = restarted.export({ from: period.from, to: period.to })
    expect(exported.events.map(event => event.id).sort()).toEqual(expected)
    expect(exported.records.map(record => record.record)).toEqual(expect.arrayContaining([other, reusedName]))
    expect(exported.records.map(record => record.record)).not.toContainEqual(hit)
    expect(exported.records.map(record => record.record)).not.toContainEqual(raw)
    const target = join(root, 'public')
    restarted.prepare(target)
    const { readFileSync } = await import('node:fs')
    expect(JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf8')).months[0].count).toBe(2)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
