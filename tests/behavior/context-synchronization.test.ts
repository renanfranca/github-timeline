import { expect, it, vi } from 'vitest'
import { synchronize } from '../../scripts/timeline/synchronize'
import { opening } from '../fixtures/activity'
import { openedEvent, pullRequest, syncClient, type Call, type SyncState } from '../fixtures/context-github-fakes'
import { contextStores, details, read, renan } from '../fixtures/context-store'

const temporaryStore = contextStores()

it('captures a new PR description during synchronization and keeps it frozen after a later edit while refreshing repository metadata', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { store, target } = temporaryStore(() => new Date().toISOString())
    const fullPr = { ...pullRequest, user: renan, created_at: '2026-12-19T15:00:00Z', merged_at: '2026-12-20T15:00:00Z', merged_by: renan, merged: true }
    const state = { feed: [openedEvent], pr: { ...fullPr, body: 'Original description' } }
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    const first = await synchronize(store, syncClient(state, []), 'recent', { now: Date.now() })
    expect(first.failed).toBe(false)
    expect(first.context).toMatchObject({ captured: 1, pending: 0, repositories: { refreshed: 1 } })

    const merged = { id: '2002', type: 'PullRequestEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-12-20T15:00:00Z', payload: { action: 'closed', number: 7, pull_request: { ...pullRequest, merged: true } } }
    state.feed = [merged, openedEvent]
    state.pr = { ...fullPr, body: 'Edited description' }
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'))
    const calls: Call[] = []
    const second = await synchronize(store, syncClient(state, calls), 'recent', { now: Date.now() })

    expect(second.failed).toBe(false)
    expect(second.snapshot.events.map(event => event.type).sort()).toEqual(['pr_merged', 'pr_opened'])
    store.prepare(target)
    expect(details(target, '2026-12').map(detail => [detail.id, detail.text, detail.capturedAt])).toEqual([
      ['repo:42:pr_merged:7', 'Original description', '2026-12-20T12:00:00.000Z'],
      ['repo:42:pr_opened:7', 'Original description', '2026-12-20T12:00:00.000Z'],
    ])
    expect(read(target, 'repositories.json').repositories[0].collectedAt).toBe('2026-12-21T12:00:00.000Z')
  } finally { vi.useRealTimers() }
})

it('records a transient detail failure as pending without changing synchronization status, then retries it and never selects untouched legacy events', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { store, target } = temporaryStore(() => new Date().toISOString())
    const legacy = opening({ id: 'repo:42:issue_opened:3', type: 'issue_opened', resource: { number: 3 }, url: 'https://github.com/example/project/issues/3', timestamp: '2026-11-29T10:00:00Z', localDate: '2026-11-29' })
    store.update({ events: [legacy] })
    const state = { feed: [openedEvent], pr: { ...pullRequest, user: renan, body: 'Description' }, prStatus: 500 }
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    const calls: Call[] = []
    const first = await synchronize(store, syncClient(state, calls), 'recent', { now: Date.now() })

    expect(first.failed).toBe(false)
    expect(first.snapshot.events.map(event => event.id)).toContain('repo:42:pr_opened:7')
    expect(first.context).toMatchObject({ captured: 0, pending: 1 })
    expect(first.snapshot.manifest.context?.pending).toHaveLength(1)
    expect(calls.some(call => call.path.endsWith('/issues/3'))).toBe(false)

    delete (state as { prStatus?: number }).prStatus
    vi.setSystemTime(new Date('2026-12-20T18:00:00Z'))
    const second = await synchronize(store, syncClient(state, []), 'recent', { now: Date.now() })
    expect(second.context).toMatchObject({ captured: 1, pending: 0 })
    expect(second.snapshot.manifest.context?.pending).toEqual([])
    store.prepare(target)
    expect(details(target, '2026-12').map(detail => detail.text)).toEqual(['Description'])
  } finally { vi.useRealTimers() }
})

// A branch creation has no detail, so only a pending repository can bring its repository back into context capture.
const branchEvent = { id: '2003', type: 'CreateEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-12-19T15:00:00Z', payload: { ref_type: 'branch', ref: 'feature' } }
const branchState = (overrides: Partial<SyncState>): SyncState => ({ feed: [branchEvent], pr: { ...pullRequest, user: renan, body: 'Description' }, ...overrides })

it('records a failed repository refresh as pending and retries it in a later synchronization that settles no day', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { store, target } = temporaryStore(() => new Date().toISOString())
    const state = branchState({ repoStatus: 500 })
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    const first = await synchronize(store, syncClient(state, []), 'recent', { now: Date.now() })

    expect(first.failed).toBe(false)
    expect(first.snapshot.events.map(event => event.type)).toEqual(['ref_created'])
    expect(first.context?.repositories.pending).toBe(1)
    expect(first.snapshot.manifest.context?.pendingRepositories).toHaveLength(1)

    delete state.repoStatus
    state.lanesStatus = 500
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'))
    const calls: Call[] = []
    const second = await synchronize(store, syncClient(state, calls), 'recent', { now: Date.now() })

    expect(second.failed).toBe(true)
    expect(calls.map(call => call.path)).toContain('/repos/example/project')
    expect(second.context?.repositories.refreshed).toBe(1)
    expect(second.snapshot.manifest.context).not.toHaveProperty('pendingRepositories')
    store.prepare(target)
    expect(read(target, 'repositories.json').repositories[0].collectedAt).toBe('2026-12-21T12:00:00.000Z')
  } finally { vi.useRealTimers() }
})

it('records a repository the rate limit kept from being refreshed as pending without requesting it', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { store } = temporaryStore(() => new Date().toISOString())
    const state = branchState({ feedExhausted: true })
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    const calls: Call[] = []
    const result = await synchronize(store, syncClient(state, calls), 'recent', { now: Date.now() })

    expect(result.snapshot.events.map(event => event.type)).toEqual(['ref_created'])
    expect(calls.some(call => call.path.startsWith('/repos/'))).toBe(false)
    expect(result.snapshot.manifest.context?.pendingRepositories).toHaveLength(1)
  } finally { vi.useRealTimers() }
})

it('clears a pending repository once it is established unavailable and publishes the unavailable card', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { store, target } = temporaryStore(() => new Date().toISOString())
    const state = branchState({ repoStatus: 500 })
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    await synchronize(store, syncClient(state, []), 'recent', { now: Date.now() })

    state.repoStatus = 404
    state.lanesStatus = 500
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'))
    const second = await synchronize(store, syncClient(state, []), 'recent', { now: Date.now() })

    expect(second.failed).toBe(true)
    expect(second.context?.repositories.unavailable).toBe(1)
    expect(second.snapshot.manifest.context).not.toHaveProperty('pendingRepositories')
    expect(Object.values(second.snapshot.manifest.context?.repositories ?? {})).toEqual(['2026-12-21T12:00:00.000Z'])
    store.prepare(target)
    expect(read(target, 'repositories.json').repositories).toEqual([
      expect.objectContaining({ unavailable: true }),
    ])
  } finally { vi.useRealTimers() }
})
