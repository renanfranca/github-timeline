import type { TimelineEvent } from '../../src/timeline/events'
import type { Capture } from '../../scripts/timeline/adapters/source-store'
import { SnapshotStore, type Snapshot } from '../../scripts/timeline/adapters/snapshot-store'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { synchronize, type CollectorState } from '../../scripts/timeline/synchronize'
import { logicalHash } from '../../scripts/timeline/known-events'
import { opening } from './activity'
import { renan, repo, json, legacySettled, migrateFromStorageVersion3 } from './public-activity'

export const legacyNow = Date.parse('2026-12-20T12:00:00Z')
export const hour = 3600000

export function pullRequest(number: number, overrides: Partial<TimelineEvent> = {}): TimelineEvent {
  const numbered: Partial<TimelineEvent> = {
    id: 'repo:42:pr_opened:' + number, resource: { number }, url: 'https://github.com/example/project/pull/' + number,
    sourceRefs: [{ source: 'rest-search', id: 'pr_opened:' + number }],
  }
  return opening({ ...numbered, ...overrides } as Partial<TimelineEvent>)
}

export function star(timestamp = '2026-11-30T13:00:00Z'): TimelineEvent {
  return {
    id: 'event:901', type: 'star', timestamp, localDate: timestamp.slice(0, 10), actor: renan, relationship: 'actor',
    repository: { id: 42, name: 'example/project' }, resource: {}, sourceRefs: [{ source: 'gharchive', id: '901' }],
    url: 'https://github.com/example/project', subject: 'Starred example/project',
  }
}

// A store migrated from storage version 3, where every stored event lacks its original.
export function legacyStore(root: string, events: TimelineEvent[], captures: Capture[] = []): SnapshotStore {
  const store = new SnapshotStore(root)
  store.initialize()
  const initial = store.update({ events, recentFrom: '2026-12-19', recentEligible: '2026-12-19', settled: legacySettled('2026-11-01') })
  migrateFromStorageVersion3(store, root, initial.manifest)
  if (captures.length) store.update({ captures })
  return store
}

type Route = (path: string, query: string) => Response | undefined

export function legacyClient(calls: string[], route: Route = () => undefined, now = legacyNow): GitHubRest {
  return new GitHubRest({ now: () => now, sleep: async () => {}, transport: async input => {
    const url = new URL(String(input))
    const path = url.pathname
    calls.push(path)
    const answer = route(path, url.searchParams.get('q') ?? '')
    if (answer) return answer
    if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
    if (path.endsWith('/events/public')) return json([])
    if (path === '/repos/example/project') return json(repo)
    return new Response(null, { status: 404 })
  } })
}

export const status = (snapshot: Snapshot, event: TimelineEvent) => snapshot.manifest.legacySources[logicalHash(event.id)]

type Run = { state?: CollectorState; now?: number; from?: string }

export function recoverLegacy(store: SnapshotStore, client: GitHubRest, { state = {}, now = legacyNow, from = '2026-11-01' }: Run = {}) {
  return synchronize(store, client, 'recent', state, now, { enabled: 'true', from })
}

export const limited = () => new Response(null, { status: 429, headers: { 'retry-after': '3600' } })
export const unavailable = () => new Response(null, { status: 503 })

export const push = {
  id: '902', type: 'PushEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-11-30T14:00:00Z',
  payload: { ref: 'refs/heads/main', before: 'a'.repeat(40), head: 'b'.repeat(40) },
}
export const storedPush = (retryable: boolean, source: Capture['source'] = 'rest-events'): Capture => ({
  source, identity: '902', day: '2026-11-30', capturedAt: '2026-11-30T14:00:00Z', kind: 'original', events: [], record: push, retryable,
})
export const feedWithPush = (path: string) => path.endsWith('/events/public') ? json([push])
  : path.includes('/compare/') ? json({ status: 'ahead', total_commits: 0, commits: [] }) : undefined
