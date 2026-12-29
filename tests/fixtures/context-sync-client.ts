import { afterEach, beforeEach, vi } from 'vitest'

import type { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize, type Synchronization } from '../../scripts/timeline/synchronize'

import { exhausted, publicRepo, type Call } from './context-github-fakes'
import { githubClient, reply, type Routes } from './github-routes'
import { profile, renan } from './public-activity'

export type SyncState = {
  feed: unknown[]
  pr: Record<string, unknown>
  prStatus?: number
  lanesStatus?: number
  feedExhausted?: boolean
  repoStatus?: number
}
export function syncClient(state: SyncState, calls: Call[]) {
  const orRefusal = (status: number | undefined, answer: unknown) =>
    status ? reply(status) : answer
  const feed = () =>
    state.feedExhausted
      ? reply(200, exhausted(Date.now() + 3_600_000), state.feed)
      : state.feed
  const stars = () =>
    publicRepo(42, 'example/project', { stargazers_count: calls.length })
  const routes: Routes = {
    '/users/renanfranca': profile,
    '*/events/public': () => orRefusal(state.lanesStatus, feed()),
    '/search/*': () =>
      orRefusal(state.lanesStatus, {
        total_count: 0,
        incomplete_results: false,
        items: [],
      }),
    '/repos/example/project': () => orRefusal(state.repoStatus, stars()),
    '/repos/example/project/pulls/7': () => orRefusal(state.prStatus, state.pr),
  }
  return githubClient(routes, {}, calls).client
}
// The store and the client read the same clock, which only a synchronization moves.
export function fakeDates(): void {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())
}

export function synchronizeAt(
  instant: string,
  store: SnapshotStore,
  state: SyncState,
  calls: Call[] = [],
): Promise<Synchronization> {
  vi.setSystemTime(new Date(instant))
  return synchronize(store, syncClient(state, calls), 'recent', { now: Date.now() })
}

export const pullRequest = {
  number: 7,
  title: 'Seed improvement',
  html_url: 'https://github.com/example/project/pull/7',
}
export const openedEvent = {
  id: '2001',
  type: 'PullRequestEvent',
  actor: renan,
  repo: { id: 42, name: 'example/project' },
  created_at: '2026-12-19T15:00:00Z',
  payload: { action: 'opened', number: 7, pull_request: pullRequest },
}
