import { expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { importHistory } from '../../scripts/timeline/import-history'
import { archiveQuery } from '../../scripts/timeline/adapters/gharchive'

it('queries the exact local November interval with only the adjacent UTC boundary partition', () => {
  const sql = archiveQuery('2026-11')
  expect(sql).toContain('`githubarchive.month.202611`')
  expect(sql).toContain('`githubarchive.day.20261201`')
  expect(sql).toContain("created_at >= TIMESTAMP('2026-11-01T03:00:00Z')")
  expect(sql).toContain("created_at < TIMESTAMP('2026-12-01T03:00:00Z')")
  expect(sql).toContain('actor.id = 6011616')
  expect(() => archiveQuery('2026-13')).toThrow()
  expect(() => archiveQuery('2013-11')).toThrow()
})

it('imports bounded NDJSON with partial sample coverage, then replaces it with a declared month and stable output', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'archive-test-'))
  try {
    const store = new SnapshotStore(join(directory, 'data'))
    store.initialize()
    const file = join(directory, 'events.ndjson')
    const actor = { login: 'renanfranca', id: 6011616 }
    const record = { id: '100', type: 'WatchEvent', actor, repo: { id: 42, name: 'example/project' },
      created_at: '2026-11-01 03:00:00 UTC', payload: JSON.stringify({ action: 'started' }) }
    writeFileSync(file, JSON.stringify(record) + '\n')
    const client = new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return new Response(JSON.stringify({ ...actor, created_at: '2013-11-22T16:03:44Z' }))
      if (path === '/repos/example/project') return new Response(JSON.stringify({ id: 42, full_name: 'example/project', private: false, visibility: 'public', html_url: 'https://github.com/example/project' }))
      return new Response(null, { status: 404 })
    } })
    await importHistory(store, client, file)
    expect(store.validate().manifest.months[0].coverage[0].status).toBe('partial')
    const result = await importHistory(store, client, file, '2026-11')
    expect(result.failed).toBe(false)
    expect(result.snapshot.events.map(event => [event.type, event.localDate])).toEqual([['star', '2026-11-01']])
    expect(result.snapshot.manifest.months[0].coverage[0].status).toBe('consulted')
    const before = result.snapshot.manifest
    expect((await importHistory(store, client, file, '2026-11')).snapshot.manifest).toEqual(before)
    writeFileSync(file, JSON.stringify(record) + '\n{"truncated"\n')
    expect((await importHistory(store, client, file, '2026-11')).failed).toBe(true)
    expect(store.validate().events).toHaveLength(1)
    expect(store.validate().manifest.months[0].coverage[0].status).toBe('consulted')
    expect((await importHistory(store, client, file)).snapshot.manifest.months[0].coverage[0].status).toBe('consulted')
  } finally { rmSync(directory, { recursive: true, force: true }) }
})

it('excludes conflicting identity and out-of-period records, supports corroborated missing IDs and records an empty consulted month', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'archive-test-'))
  try {
    const store = new SnapshotStore(join(directory, 'data'))
    store.initialize()
    const file = join(directory, 'events.json')
    const client = new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return new Response(JSON.stringify({ login: 'renanfranca', id: 6011616, created_at: '2013-11-22T16:03:44Z' }))
      if (path === '/repos/example/project') return new Response(JSON.stringify({ id: 42, full_name: 'example/project', private: false, visibility: 'public', html_url: 'https://github.com/example/project' }))
      return new Response(null, { status: 404 })
    } })
    const record = { id: '100', type: 'WatchEvent', actor: { login: 'renanfranca' }, repo: { id: '42', name: 'example/project' }, created_at: '2026-11-01T03:00:00Z', payload: { action: 'started' } }
    writeFileSync(file, JSON.stringify([
      record,
      { ...record, id: '101', actor: { login: 'renanfranca', id: 99 } },
      { ...record, id: '102', created_at: '2026-11-01T02:59:59Z' },
      { ...record, id: '103', version: 2 },
    ]))
    const result = await importHistory(store, client, file, '2026-11')
    expect(result.failed).toBe(true)
    expect(result.snapshot.events.map(event => event.id)).toEqual(['event:100'])
    expect(result.excluded).toBe(3)
    writeFileSync(file, '[]')
    const empty = await importHistory(store, client, file, '2026-10')
    expect(empty.snapshot.manifest.months.find(entry => entry.month === '2026-10')).toMatchObject({ count: 0, coverage: [{ status: 'consulted' }] })
    writeFileSync(file, '[{"truncated":')
    await expect(importHistory(store, client, file, '2026-10')).rejects.toThrow('Malformed')
    expect(store.validate().events).toHaveLength(1)
  } finally { rmSync(directory, { recursive: true, force: true }) }
})

it('excludes a removed archive action on replay without another resource detail request', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'archive-exclusion-'))
  try {
    const store = new SnapshotStore(join(directory, 'data'))
    store.initialize()
    const actor = { id: 6011616, login: 'renanfranca' }
    const record = { id: '900', type: 'WatchEvent', actor, repo: { id: 42, name: 'example/project' }, created_at: '2026-11-01T03:00:00Z', payload: { action: 'started' } }
    const file = join(directory, 'events.ndjson')
    writeFileSync(file, JSON.stringify(record) + '\n')
    const requests: string[] = []
    const client = () => new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      requests.push(path)
      if (path === '/users/renanfranca') return new Response(JSON.stringify({ ...actor, created_at: '2013-11-22T16:03:44Z' }))
      if (path === '/repos/example/project') return new Response(JSON.stringify({ id: 42, full_name: 'example/project', private: false, html_url: 'https://github.com/example/project' }))
      return new Response(null, { status: 404 })
    } })
    const imported = await importHistory(store, client(), file, '2026-11')
    store.remove(imported.snapshot.events[0].id)
    requests.length = 0
    const replay = await importHistory(new SnapshotStore(store.root), client(), file, '2026-11')
    expect(replay.snapshot.events).toEqual([])
    expect(replay.failed).toBe(false)
    expect(requests).toEqual(['/users/renanfranca'])
  } finally { rmSync(directory, { recursive: true, force: true }) }
})

it('keeps full archive consultation with inherent limitations when later samples succeed or fail', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'archive-full-limited-'))
  try {
    const store = new SnapshotStore(join(directory, 'data'))
    store.initialize()
    const file = join(directory, 'events.ndjson')
    const actor = { id: 6011616, login: 'renanfranca' }
    const record = { id: '900', type: 'WatchEvent', actor, repo: { id: 42, name: 'example/project' },
      created_at: '2026-11-01T03:00:00Z', payload: { action: 'started' } }
    const client = () => new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return new Response(JSON.stringify({ ...actor, created_at: '2013-11-22T16:03:44Z' }))
      if (path === '/repos/example/project') return new Response(JSON.stringify({ id: 42, full_name: 'example/project', private: false, html_url: 'https://github.com/example/project' }))
      return new Response(null, { status: 404 })
    } })
    writeFileSync(file, [record, { ...record, id: '901', type: 'UnsupportedEvent' }].map(row => JSON.stringify(row)).join('\n'))
    const full = await importHistory(store, client(), file, '2026-11')
    expect(full.failed).toBe(false)
    const evidence = full.snapshot.manifest.months[0].coverage[0]
    expect(evidence).toMatchObject({ status: 'partial', from: '2026-11-01', to: '2026-11-30', reasons: ['archive-declared-full', 'unsupported-event'] })
    expect(full.snapshot.manifest.collector.settled.gharchive).toEqual([{ from: '2026-11-01', to: '2026-11-30' }])
    writeFileSync(file, JSON.stringify(record))
    const sampled = await importHistory(store, client(), file)
    expect(sampled.snapshot.manifest.months[0].coverage).toContainEqual(evidence)
    writeFileSync(file, JSON.stringify(record) + '\n{"truncated"\n')
    const failed = await importHistory(store, client(), file)
    expect(failed.failed).toBe(true)
    expect(failed.snapshot.manifest.months[0].coverage).toContainEqual(evidence)
    expect(failed.snapshot.manifest.months[0].coverage.some(coverage => coverage.reasons.includes('archive-invalid-record'))).toBe(true)
    expect(failed.snapshot.events.map(row => row.id)).toEqual(['event:900'])
    expect(failed.snapshot.manifest.collector.settled.gharchive).toEqual([{ from: '2026-11-01', to: '2026-11-30' }])
  } finally { rmSync(directory, { recursive: true, force: true }) }
})
