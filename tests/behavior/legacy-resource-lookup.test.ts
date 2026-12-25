import { expect, it } from 'vitest'
import type { TimelineEvent } from '../../src/timeline/events'
import { temporaryRoots } from '../fixtures/temporary-roots'
import { renan, repo, pr, json } from '../fixtures/public-activity'
import { legacyStore, legacyClient, pullRequest, status, recoverLegacy } from '../fixtures/legacy-store'

const root = temporaryRoots('timeline-legacy-lookup-')
const answering = (resource: string, record: Record<string, unknown>) => (path: string) => path.endsWith(resource) ? json(record) : undefined

it.each([
  ['another number', { number: 99 }],
  ['a private flag', { number: 8, private: true }],
  ['private visibility', { number: 8, visibility: 'private' }],
  ['internal visibility', { number: 8, visibility: 'internal' }],
])('withholds a legacy resource whose detail has %s', async (_, detail) => {
  const opened = pullRequest(8)
  const store = legacyStore(root(), [opened])

  const result = await recoverLegacy(store, legacyClient([], answering('/pulls/8', { ...pr, ...detail })))

  expect(result.failed).toBe(false)
  expect(status(result.snapshot, opened)).toBe('unavailable')
  expect(result.snapshot.sources).toEqual([])
})

const sha = 'c'.repeat(40)
const commit = {
  ...pullRequest(1), id: 'repo:42:commit:' + sha, type: 'commit', resource: { sha },
  url: 'https://github.com/example/project/commit/' + sha, sourceRefs: [{ source: 'rest-search', id: 'commit:' + sha }],
} as TimelineEvent

it.each([[renan.id, 'recovered'], [99, 'unavailable']])('recovers a legacy commit only when its detail has the same author (author %s)', async (author, expected) => {
  const store = legacyStore(root(), [commit])

  const result = await recoverLegacy(store, legacyClient([], answering('/commits/' + sha, { sha, author: { id: author } })))

  expect(status(result.snapshot, commit)).toBe(expected)
})

it('withholds a legacy commit whose detail has another sha', async () => {
  const store = legacyStore(root(), [commit])

  const result = await recoverLegacy(store, legacyClient([], answering('/commits/' + sha, { sha: 'd'.repeat(40), author: { id: renan.id } })))

  expect(status(result.snapshot, commit)).toBe('unavailable')
})

const comment = {
  ...pullRequest(3, { timestamp: '2026-11-05T15:00:00Z', localDate: '2026-11-05' }), id: 'repo:42:issue_comment:55', type: 'issue_comment',
  resource: { number: 3, id: 55 }, url: 'https://github.com/example/project/issues/3', sourceRefs: [{ source: 'gharchive', id: '555' }],
} as TimelineEvent

it.each([[55, 'recovered'], [56, 'unavailable']])('recovers a legacy comment only when its detail has the same id (id %s)', async (id, expected) => {
  const store = legacyStore(root(), [comment])

  const result = await recoverLegacy(store, legacyClient([], answering('/issues/comments/55', { id })))

  expect(status(result.snapshot, comment)).toBe(expected)
})

it('looks up resources with the same path separately in each repository', async () => {
  const project = pullRequest(8)
  const other = pullRequest(8, {
    id: 'repo:43:pr_opened:8', repository: { id: 43, name: 'example/other' }, url: 'https://github.com/example/other/pull/8',
  })
  const store = legacyStore(root(), [project, other])
  const route = (path: string) => path === '/repos/example/other'
    ? json({ ...repo, id: 43, full_name: 'example/other', html_url: 'https://github.com/example/other' })
    : path === '/repos/example/project/pulls/8' ? json({ ...pr, number: 8 }) : undefined

  const result = await recoverLegacy(store, legacyClient([], route))

  expect(status(result.snapshot, project)).toBe('recovered')
  expect(status(result.snapshot, other)).toBe('unavailable')
})

it('associates one resource lookup with the legacy actions of each day separately', async () => {
  const opened = pullRequest(8)
  const merged = pullRequest(8, {
    id: 'repo:42:pr_merged:8', type: 'pr_merged', timestamp: '2026-12-02T12:00:00Z', localDate: '2026-12-02',
    sourceRefs: [{ source: 'rest-search', id: 'pr_merged:8' }],
  })
  const store = legacyStore(root(), [opened, merged])
  const calls: string[] = []

  const result = await recoverLegacy(store, legacyClient(calls, answering('/pulls/8', { ...pr, number: 8 })))

  expect(calls.filter(path => path.endsWith('/pulls/8'))).toHaveLength(1)
  const details = result.snapshot.sources.filter(source => source.identity.endsWith('/pulls/8'))
  expect(details.map(source => [source.day, source.events.map(event => event.id)]).sort()).toEqual([
    ['2026-11-30', [opened.id]],
    ['2026-12-02', [merged.id]],
  ])
})
