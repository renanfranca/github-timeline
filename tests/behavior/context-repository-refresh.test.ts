import { expect, it, vi } from 'vitest'

import { synchronize } from '../../scripts/timeline/synchronize'
import type { Call } from '../fixtures/context-github-fakes'
import { contextStores, read, renan } from '../fixtures/context-store'
import { pullRequest, syncClient, type SyncState } from '../fixtures/context-sync-client'

const temporaryStore = contextStores()

// A branch creation has no detail, so only a pending repository can bring its repository back into context capture.
const branchEvent = {
  id: '2003',
  type: 'CreateEvent',
  actor: renan,
  repo: { id: 42, name: 'example/project' },
  created_at: '2026-12-19T15:00:00Z',
  payload: { ref_type: 'branch', ref: 'feature' },
}

const branchState = (overrides: Partial<SyncState>): SyncState => ({
  feed: [branchEvent],
  pr: { ...pullRequest, user: renan, body: 'Description' },
  ...overrides,
})

it('records a failed repository refresh as pending and retries it in a later synchronization that settles no day', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { store, target } = temporaryStore(() => new Date().toISOString())
    const state = branchState({ repoStatus: 500 })
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    const first = await synchronize(store, syncClient(state, []), 'recent', {
      now: Date.now(),
    })

    expect(first.failed).toBe(false)
    expect(first.snapshot.events.map((event) => event.type)).toEqual(['ref_created'])
    expect(first.context?.repositories.pending).toBe(1)
    expect(first.snapshot.manifest.context?.pendingRepositories).toHaveLength(1)

    delete state.repoStatus
    state.lanesStatus = 500
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'))
    const calls: Call[] = []
    const second = await synchronize(store, syncClient(state, calls), 'recent', {
      now: Date.now(),
    })

    expect(second.failed).toBe(true)
    expect(calls.map((call) => call.path)).toContain('/repos/example/project')
    expect(second.context?.repositories.refreshed).toBe(1)
    expect(second.snapshot.manifest.context).not.toHaveProperty('pendingRepositories')
    store.prepare(target)
    expect(read(target, 'repositories.json').repositories[0].collectedAt).toBe(
      '2026-12-21T12:00:00.000Z',
    )
  } finally {
    vi.useRealTimers()
  }
})

it('records a repository the rate limit kept from being refreshed as pending without requesting it', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { store } = temporaryStore(() => new Date().toISOString())
    const state = branchState({ feedExhausted: true })
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    const calls: Call[] = []
    const result = await synchronize(store, syncClient(state, calls), 'recent', {
      now: Date.now(),
    })

    expect(result.snapshot.events.map((event) => event.type)).toEqual(['ref_created'])
    expect(calls.some((call) => call.path.startsWith('/repos/'))).toBe(false)
    expect(result.snapshot.manifest.context?.pendingRepositories).toHaveLength(1)
  } finally {
    vi.useRealTimers()
  }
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
    const second = await synchronize(store, syncClient(state, []), 'recent', {
      now: Date.now(),
    })

    expect(second.failed).toBe(true)
    expect(second.context?.repositories.unavailable).toBe(1)
    expect(second.snapshot.manifest.context).not.toHaveProperty('pendingRepositories')
    expect(Object.values(second.snapshot.manifest.context?.repositories ?? {})).toEqual([
      '2026-12-21T12:00:00.000Z',
    ])
    store.prepare(target)
    expect(read(target, 'repositories.json').repositories).toEqual([
      expect.objectContaining({ unavailable: true }),
    ])
  } finally {
    vi.useRealTimers()
  }
})
