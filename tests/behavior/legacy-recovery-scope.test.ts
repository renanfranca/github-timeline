import { expect, it } from 'vitest'
import type { TimelineEvent } from '../../src/timeline/events'
import { temporaryRoots } from '../fixtures/temporary-roots'
import { renan, pr, json } from '../fixtures/public-activity'
import { legacyStore, legacyClient, pullRequest, star, status, recoverLegacy, limited, unavailable, legacyNow, hour, storedPush, feedWithPush } from '../fixtures/legacy-store'

const root = temporaryRoots('timeline-legacy-scope-')
const onDay = (day: string) => ({ timestamp: day + 'T15:00:00Z', localDate: day })
const pulls = (calls: string[]) => calls.filter(path => path.includes('/pulls/'))

it('recovers a legacy action on the latest eligible day and leaves a later one untouched', async () => {
  const eligible = pullRequest(8, onDay('2026-12-19'))
  const later = pullRequest(9, onDay('2026-12-20'))
  const store = legacyStore(root(), [eligible, later])
  const calls: string[] = []

  const result = await recoverLegacy(store, legacyClient(calls, path => path.endsWith('/pulls/8') ? json({ ...pr, number: 8 }) : undefined))

  expect(status(result.snapshot, eligible)).toBe('recovered')
  expect(status(result.snapshot, later)).toBe('missing')
  expect(pulls(calls)).toEqual(['/repos/example/project/pulls/8'])
})

it('records nothing about the Events feed for a day it no longer retains', async () => {
  const store = legacyStore(root(), [star('2026-11-05T15:00:00Z')])

  const result = await recoverLegacy(store, legacyClient([]))

  expect(result.snapshot.manifest.legacyRecovery).toBeUndefined()
})

it('marks a star outside the Events retention window unavailable even while the feed is paused', async () => {
  const starred = star('2026-11-05T15:00:00Z')
  const store = legacyStore(root(), [starred])

  const result = await recoverLegacy(store, legacyClient([]), { state: { poll: { nextPollAt: legacyNow + 1000 } } })

  expect(status(result.snapshot, starred)).toBe('unavailable')
})

it('works on one legacy day per run and consults Search only for that day', async () => {
  const store = legacyStore(root(), [pullRequest(8), pullRequest(9, onDay('2026-11-29'))])
  const calls: string[] = []
  const periods = new Set<string>()
  const route = (path: string, query: string) => {
    if (path.startsWith('/search/')) periods.add(query.split(' ').at(-1)?.replace(/^[a-z-]+:/, '') ?? '')
    return undefined
  }

  await recoverLegacy(store, legacyClient(calls, route))

  expect(pulls(calls)).toEqual(['/repos/example/project/pulls/8'])
  expect([...periods]).toEqual(['2026-11-30T03:00:00Z..2026-12-01T02:59:59Z'])
})

it('does not consult Search for a day whose missing actions Search cannot find', async () => {
  const store = legacyStore(root(), [star(), pullRequest(9, onDay('2026-11-29'))])
  const calls: string[] = []

  await recoverLegacy(store, legacyClient(calls))

  expect(calls.filter(path => path.startsWith('/search/'))).toEqual([])
})

it('consults the Events feed only for actions with a numeric official id', async () => {
  const sha = 'c'.repeat(40)
  const commit = {
    ...pullRequest(1), id: 'repo:42:commit:' + sha, type: 'commit', resource: { sha },
    url: 'https://github.com/example/project/commit/' + sha, sourceRefs: [{ source: 'gharchive', id: 'commit:' + sha }],
  } as TimelineEvent
  const calls: string[] = []

  await recoverLegacy(legacyStore(root(), [commit]), legacyClient(calls))

  expect(calls.filter(path => path.endsWith('/events/public'))).toEqual([])
})

it('compares a push from the feed again when only the archive holds its original', async () => {
  const store = legacyStore(root(), [star()], [storedPush(false, 'gharchive')])
  const calls: string[] = []

  await recoverLegacy(store, legacyClient(calls, feedWithPush))

  expect(calls.filter(path => path.includes('/compare/'))).toHaveLength(1)
})

it('looks up resources separately in two repositories that share a name', async () => {
  const first = pullRequest(8)
  const second = pullRequest(8, { id: 'repo:43:pr_opened:8', repository: { id: 43, name: 'example/project' } })
  const store = legacyStore(root(), [first, second])

  const result = await recoverLegacy(store, legacyClient([], path => path.endsWith('/pulls/8') ? json({ ...pr, number: 8 }) : undefined))

  expect(status(result.snapshot, first)).toBe('recovered')
  expect(status(result.snapshot, second)).toBe('unavailable')
})

it('fails when a Search result conflicts with a stored legacy action', async () => {
  const stored = pullRequest(7, { sourceRefs: [{ source: 'rest-events', id: '900' }] })
  const item = { ...pr, created_at: '2026-11-30T12:10:00Z', repository_url: 'https://api.github.com/repos/example/project', pull_request: { html_url: pr.html_url } }
  const route = (path: string) => path === '/search/issues' ? json({ total_count: 1, incomplete_results: false, items: [item] })
    : path.endsWith('/pulls/7') ? json({ ...item, user: renan }) : undefined

  const result = await recoverLegacy(legacyStore(root(), [stored]), legacyClient([], route))

  expect(result.failed).toBe(true)
})

it.each([
  ['rest-search', (path: string) => path.startsWith('/search/') ? limited() : undefined, (path: string) => path.startsWith('/search/')],
  ['rest-events', (path: string) => path.endsWith('/events/public') ? unavailable() : undefined, (path: string) => path.endsWith('/events/public')],
] as const)('leaves a pending %s day alone once the history start moves past it', async (source, failing, lane) => {
  const store = legacyStore(root(), [star(), pullRequest(8)])
  const first = await recoverLegacy(store, legacyClient([], failing))
  expect(first.snapshot.manifest.legacyRecovery?.pending[source]).toEqual([{ from: '2026-11-30', to: '2026-11-30' }])
  const calls: string[] = []

  await recoverLegacy(store, legacyClient(calls, undefined, legacyNow + hour), { now: legacyNow + hour, from: '2026-12-01' })

  expect(calls.filter(lane)).toEqual([])
})
