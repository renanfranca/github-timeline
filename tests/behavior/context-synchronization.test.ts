import { expect, it, vi } from 'vitest'

import { synchronize } from '../../scripts/timeline/synchronize'
import { opening } from '../fixtures/activity'
import type { Call } from '../fixtures/context-github-fakes'
import { contextStores, details, read, renan } from '../fixtures/context-store'
import { openedEvent, pullRequest, syncClient } from '../fixtures/context-sync-client'

const temporaryStore = contextStores()

it('captures a new PR description during synchronization and keeps it frozen after a later edit while refreshing repository metadata', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { store, target } = temporaryStore(() => new Date().toISOString())
    const fullPr = {
      ...pullRequest,
      user: renan,
      created_at: '2026-12-19T15:00:00Z',
      merged_at: '2026-12-20T15:00:00Z',
      merged_by: renan,
      merged: true,
    }
    const state = { feed: [openedEvent], pr: { ...fullPr, body: 'Original description' } }
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    const first = await synchronize(store, syncClient(state, []), 'recent', {
      now: Date.now(),
    })
    expect(first.failed).toBe(false)
    expect(first.context).toMatchObject({
      captured: 1,
      pending: 0,
      repositories: { refreshed: 1 },
    })

    const merged = {
      id: '2002',
      type: 'PullRequestEvent',
      actor: renan,
      repo: { id: 42, name: 'example/project' },
      created_at: '2026-12-20T15:00:00Z',
      payload: {
        action: 'closed',
        number: 7,
        pull_request: { ...pullRequest, merged: true },
      },
    }
    state.feed = [merged, openedEvent]
    state.pr = { ...fullPr, body: 'Edited description' }
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'))
    const calls: Call[] = []
    const second = await synchronize(store, syncClient(state, calls), 'recent', {
      now: Date.now(),
    })

    expect(second.failed).toBe(false)
    expect(second.snapshot.events.map((event) => event.type).sort()).toEqual([
      'pr_merged',
      'pr_opened',
    ])
    store.prepare(target)
    expect(
      details(target, '2026-12').map((detail) => [
        detail.id,
        detail.text,
        detail.capturedAt,
      ]),
    ).toEqual([
      ['repo:42:pr_merged:7', 'Original description', '2026-12-20T12:00:00.000Z'],
      ['repo:42:pr_opened:7', 'Original description', '2026-12-20T12:00:00.000Z'],
    ])
    expect(read(target, 'repositories.json').repositories[0].collectedAt).toBe(
      '2026-12-21T12:00:00.000Z',
    )
  } finally {
    vi.useRealTimers()
  }
})

it('records a transient detail failure as pending without changing synchronization status, then retries it and never selects untouched legacy events', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { store, target } = temporaryStore(() => new Date().toISOString())
    const legacy = opening({
      id: 'repo:42:issue_opened:3',
      type: 'issue_opened',
      resource: { number: 3 },
      url: 'https://github.com/example/project/issues/3',
      timestamp: '2026-11-29T10:00:00Z',
      localDate: '2026-11-29',
    })
    store.update({ events: [legacy] })
    const state = {
      feed: [openedEvent],
      pr: { ...pullRequest, user: renan, body: 'Description' },
      prStatus: 500,
    }
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    const calls: Call[] = []
    const first = await synchronize(store, syncClient(state, calls), 'recent', {
      now: Date.now(),
    })

    expect(first.failed).toBe(false)
    expect(first.snapshot.events.map((event) => event.id)).toContain(
      'repo:42:pr_opened:7',
    )
    expect(first.context).toMatchObject({ captured: 0, pending: 1 })
    expect(first.snapshot.manifest.context?.pending).toHaveLength(1)
    expect(calls.some((call) => call.path.endsWith('/issues/3'))).toBe(false)

    delete (state as { prStatus?: number }).prStatus
    vi.setSystemTime(new Date('2026-12-20T18:00:00Z'))
    const second = await synchronize(store, syncClient(state, []), 'recent', {
      now: Date.now(),
    })
    expect(second.context).toMatchObject({ captured: 1, pending: 0 })
    expect(second.snapshot.manifest.context?.pending).toEqual([])
    store.prepare(target)
    expect(details(target, '2026-12').map((detail) => detail.text)).toEqual([
      'Description',
    ])
  } finally {
    vi.useRealTimers()
  }
})
