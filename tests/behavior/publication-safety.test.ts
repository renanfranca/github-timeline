import { expect, it } from 'vitest'
import { synchronize } from '../../scripts/timeline/synchronize'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { parsePeriod } from '../../src/timeline/calendar'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { revalidatePublished } from '../../scripts/timeline/visibility'
import { normalizeEvent } from '../../scripts/timeline/normalize'
import { opening } from '../fixtures/activity'

const json = (value: unknown) => new Response(JSON.stringify(value))
const repo = (name: string, id: number, isPrivate = false) => ({
  full_name: name, id, private: isPrivate, visibility: isPrivate ? 'private' : 'public', html_url: 'https://github.com/' + name,
})
it('withholds authenticated private resources, removes confirmed inaccessible rows and retains rows after a temporary failure', async () => {
  const old = opening()
  const privateRow = opening({ id: 'private', repository: { id: 43, name: 'example/private' }, url: 'https://github.com/example/private/pull/7' })
  const deferred = opening({ id: 'deferred', repository: { id: 44, name: 'example/deferred' }, url: 'https://github.com/example/deferred/pull/7' })
  const client = new GitHubRest({ sleep: async () => {}, transport: async input => {
    const path = new URL(String(input)).pathname
    if (path === '/repos/example/private') return json(repo('example/private', 43, true))
    if (path === '/repos/example/project') return json(repo('example/project', 42))
    if (path === '/repos/example/deferred') return new Response(null, { status: 503 })
    return new Response(null, { status: 404 })
  } })
  const result = await revalidatePublished(client, [old, privateRow, deferred])
  expect(result.removeIds.sort()).toEqual(['private', old.id].sort())
  expect(result.deferredIds).toEqual(['deferred'])
  await expect(normalizeEvent(client, {
    type: 'WatchEvent', id: '1', actor: { id: 6011616, login: 'renanfranca' },
    repo: { id: 43, name: 'example/private' }, created_at: '2026-11-30T00:00:00Z', payload: { action: 'started' },
  }, 'gharchive')).rejects.toThrow('Public resource')
})

it('commits confirmed privacy removals even when unrelated acquisition fails', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-privacy-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    store.update({ events: [opening()] })
    const client = new GitHubRest({ sleep: async () => {}, transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return json({ login: 'renanfranca', id: 6011616, created_at: '2013-11-22T16:03:44Z' })
      if (path === '/repos/example/project') return json(repo('example/project', 42, true))
      return new Response(null, { status: 503 })
    } })
    const result = await synchronize(store, client, parsePeriod(new URLSearchParams('month=2026-11'), ''), {}, Date.parse('2026-12-01T10:00:00Z'))
    expect(result.failed).toBe(true)
    expect(result.privacyRemoved).toBe(1)
    expect(store.validate().events).toEqual([])
    expect(store.validate().manifest.months[0].coverage.some(coverage => coverage.status === 'partial')).toBe(true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
