import { expect, it } from 'vitest'
import { synchronize } from '../../scripts/timeline/synchronize'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { parsePeriod } from '../../src/timeline/calendar'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { normalizeEvent } from '../../scripts/timeline/normalize'
import { opening } from '../fixtures/activity'

const json = (value: unknown) => new Response(JSON.stringify(value))
const repo = (name: string, id: number, isPrivate = false) => ({
  full_name: name,
  id,
  private: isPrivate,
  visibility: isPrivate ? 'private' : 'public',
  html_url: 'https://github.com/' + name,
})
it('withholds initially private resources even with authenticated transport', async () => {
  const client = new GitHubRest({
    sleep: async () => {},
    transport: async (input) => {
      const path = new URL(String(input)).pathname
      if (path === '/repos/example/private')
        return json(repo('example/private', 43, true))
      if (path === '/repos/example/project') return json(repo('example/project', 42))
      if (path === '/repos/example/deferred') return new Response(null, { status: 503 })
      return new Response(null, { status: 404 })
    },
  })
  await expect(
    normalizeEvent(
      client,
      {
        type: 'WatchEvent',
        id: '1',
        public: false,
        actor: { id: 6011616, login: 'renanfranca' },
        repo: { id: 43, name: 'example/private' },
        created_at: '2026-11-30T00:00:00Z',
        payload: { action: 'started' },
      },
      'gharchive',
    ),
  ).rejects.toThrow('Public resource')
})

it('retains confirmed history when unrelated acquisition fails', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-privacy-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    store.update({ events: [opening()] })
    const requests: string[] = []
    const client = new GitHubRest({
      sleep: async () => {},
      transport: async (input) => {
        const path = new URL(String(input)).pathname
        requests.push(path)
        if (path === '/users/renanfranca')
          return json({
            login: 'renanfranca',
            id: 6011616,
            created_at: '2013-11-22T16:03:44Z',
          })
        if (path === '/repos/example/project')
          return json(repo('example/project', 42, true))
        return new Response(null, { status: 503 })
      },
    })
    const result = await synchronize(
      store,
      client,
      parsePeriod(new URLSearchParams('month=2026-11'), ''),
      { now: Date.parse('2026-12-01T10:00:00Z') },
    )
    expect(result.failed).toBe(true)
    expect(requests).not.toContain('/repos/example/project')
    expect(store.validate().events).toEqual([opening()])
    expect(
      store
        .validate()
        .manifest.months[0].coverage.some((coverage) => coverage.status === 'partial'),
    ).toBe(true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('reuses known Search and Events identities without details while verifying a distinct merge', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-retention-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const previous = opening({ sourceRefs: [{ source: 'rest-events', id: '900' }] })
    store.update({ events: [previous] })
    const actor = previous.actor
    const hit = {
      number: 7,
      user: actor,
      created_at: previous.timestamp,
      pull_request: { merged_at: '2026-11-30T12:28:52Z' },
      repository_url: 'https://api.github.com/repos/example/project',
    }
    const requests: string[] = []
    const client = () =>
      new GitHubRest({
        transport: async (input) => {
          const url = new URL(String(input))
          requests.push(url.pathname)
          if (url.pathname === '/users/renanfranca')
            return json({ ...actor, created_at: '2013-11-22T16:03:44Z' })
          if (url.pathname.endsWith('/events/public'))
            return json([
              {
                id: '900',
                type: 'PullRequestEvent',
                actor,
                repo: previous.repository,
                created_at: previous.timestamp,
                payload: { action: 'opened', number: 7, pull_request: { number: 7 } },
              },
            ])
          if (url.pathname.startsWith('/search/')) {
            const items = url.searchParams.get('q')?.includes('is:pr') ? [hit] : []
            return json({ total_count: items.length, incomplete_results: false, items })
          }
          if (url.pathname === '/repos/example/project')
            return json(repo('example/project', 42))
          if (url.pathname === '/repos/example/project/pulls/7')
            return json({
              number: 7,
              user: actor,
              created_at: previous.timestamp,
              merged_at: hit.pull_request.merged_at,
              merged_by: { id: 99, login: 'maintainer' },
              title: 'Changed title',
              html_url: previous.url,
            })
          return new Response(null, { status: 404 })
        },
      })
    const period = parsePeriod(new URLSearchParams('month=2026-11'), '')
    const result = await synchronize(store, client(), period, {
      now: Date.parse('2026-12-01T10:00:00Z'),
    })
    expect(result.failed).toBe(false)
    expect(result.snapshot.events.find((event) => event.type === 'pr_opened')).toEqual({
      ...previous,
      sourceRefs: [
        { source: 'rest-events', id: '900' },
        { source: 'rest-search', id: 'pr_opened:7' },
      ],
    })
    expect(
      result.snapshot.events.find((event) => event.type === 'pr_merged'),
    ).toMatchObject({ actor: { id: 99 }, relationship: 'accepted_pr' })
    // Acquisition identifies the repository once and verifies only the distinct merge; inline
    // context then requests the PR record, whose fixture lacks a description field.
    expect(requests.filter((path) => path.startsWith('/repos/'))).toEqual([
      '/repos/example/project',
      '/repos/example/project/pulls/7',
      '/repos/example/project/pulls/7',
    ])

    store.remove(previous.id)
    requests.length = 0
    const replay = await synchronize(new SnapshotStore(root), client(), period, {
      now: Date.parse('2026-12-01T10:00:00Z'),
    })
    expect(replay.failed).toBe(false)
    expect(replay.snapshot.events.map((event) => event.type)).toEqual(['pr_merged'])
    expect(requests.filter((path) => path.startsWith('/repos/'))).toEqual([
      '/repos/example/project',
    ])
    expect(replay.context).toMatchObject({
      captured: 0,
      pending: 0,
      repositories: { refreshed: 1 },
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
