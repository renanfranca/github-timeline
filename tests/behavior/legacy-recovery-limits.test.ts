import { expect, it } from 'vitest'
import { temporaryRoots } from '../fixtures/temporary-roots'
import { pr, json } from '../fixtures/public-activity'
import { legacyStore, legacyClient, pullRequest, star, status, recoverLegacy, limited, unavailable, legacyNow, hour, storedPush, feedWithPush } from '../fixtures/legacy-store'

const root = temporaryRoots('timeline-legacy-limits-')
const search429 = (path: string) => path.startsWith('/search/') ? limited() : undefined

it('stops looking up legacy resources once Search imposes a rate limit', async () => {
  const opened = pullRequest(8)
  const store = legacyStore(root(), [opened])
  const calls: string[] = []

  const result = await recoverLegacy(store, legacyClient(calls, search429))

  expect(result.failed).toBe(true)
  expect(calls.filter(path => path.startsWith('/repos/'))).toEqual([])
  expect(status(result.snapshot, opened)).toBe('missing')
})

it('marks a star outside the Events retention window as unavailable without any request', async () => {
  const starred = star('2026-11-05T15:00:00Z')
  const store = legacyStore(root(), [starred])
  const calls: string[] = []

  const result = await recoverLegacy(store, legacyClient(calls))

  expect(result.failed).toBe(false)
  expect(calls).toEqual([])
  expect(status(result.snapshot, starred)).toBe('unavailable')
})

it('keeps a star missing when Search fails on its day while still recovering a resource of that day', async () => {
  const starred = star('2026-11-05T15:00:00Z')
  const opened = pullRequest(8, { timestamp: '2026-11-05T15:00:00Z', localDate: '2026-11-05' })
  const store = legacyStore(root(), [starred, opened])
  const route = (path: string) => path.startsWith('/search/') ? unavailable() : path.endsWith('/pulls/8') ? json({ ...pr, number: 8 }) : undefined

  const result = await recoverLegacy(store, legacyClient([], route))

  expect(result.failed).toBe(true)
  expect(status(result.snapshot, starred)).toBe('missing')
  expect(status(result.snapshot, opened)).toBe('recovered')
})

it('defers the Events feed while its poll interval is pending', async () => {
  const starred = star()
  const store = legacyStore(root(), [starred])
  const calls: string[] = []

  const result = await recoverLegacy(store, legacyClient(calls), { state: { poll: { nextPollAt: legacyNow + 1000 } } })

  expect(result.failed).toBe(false)
  expect(calls).toEqual([])
  expect(status(result.snapshot, starred)).toBe('missing')
  expect(result.snapshot.manifest.legacyRecovery).toBeUndefined()
})

it('defers the Events feed while the authenticated rate limit is pending and keeps the Search day pending', async () => {
  const store = legacyStore(root(), [star(), pullRequest(8)])
  const calls: string[] = []

  const result = await recoverLegacy(store, legacyClient(calls, search429))

  expect(calls.filter(path => path.endsWith('/events/public'))).toEqual([])
  expect(result.snapshot.manifest.legacyRecovery?.pending).toEqual({ 'rest-search': [{ from: '2026-11-30', to: '2026-11-30' }] })
})

it('keeps a confirmed unavailable resource missing after a transient failure in the same run', async () => {
  const events = [pullRequest(8), pullRequest(9)]
  const store = legacyStore(root(), events)
  let first: string | undefined
  const route = (path: string) => {
    if (!/\/pulls\/\d+$/.test(path)) return undefined
    first ??= path
    return path === first ? unavailable() : new Response(null, { status: 404 })
  }

  const result = await recoverLegacy(store, legacyClient([], route))

  expect(result.failed).toBe(true)
  expect(events.map(event => status(result.snapshot, event))).toEqual(['missing', 'missing'])
})

it.each([[false, 0], [true, 1]])('compares a push from the feed again only when its stored original is retryable (retryable=%s)', async (retryable, comparisons) => {
  const store = legacyStore(root(), [star()], [storedPush(retryable)])
  const calls: string[] = []

  await recoverLegacy(store, legacyClient(calls, feedWithPush))

  expect(calls.filter(path => path.includes('/compare/'))).toHaveLength(comparisons)
})

it('looks up at most twelve legacy resources per run and starts the next run with the least recently attempted', async () => {
  const numbers = Array.from({ length: 13 }, (_, index) => index + 1)
  const store = legacyStore(root(), numbers.map(number => pullRequest(number)))
  const firstCalls: string[] = []
  const secondCalls: string[] = []
  const route = (path: string) => /\/pulls\/\d+$/.test(path) ? unavailable() : undefined
  const pulls = (calls: string[]) => [...new Set(calls.filter(path => path.includes('/pulls/')))]

  await recoverLegacy(store, legacyClient(firstCalls, route))
  await recoverLegacy(store, legacyClient(secondCalls, route, legacyNow + hour), { now: legacyNow + hour })

  const tried = pulls(firstCalls)
  const leftOut = numbers.map(number => '/repos/example/project/pulls/' + number).filter(path => !tried.includes(path))
  expect(tried).toHaveLength(12)
  expect(leftOut).toHaveLength(1)
  expect(pulls(secondCalls)[0]).toBe(leftOut[0])
})
