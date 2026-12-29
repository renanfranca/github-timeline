import { expect, it } from 'vitest'
import { backfillContext } from '../../scripts/timeline/context'
import { summaryLine } from '../../scripts/timeline/context-outcomes'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { fakeClient, publicRepo, type Call } from '../fixtures/context-github-fakes'
import { contextStores, details, renan } from '../fixtures/context-store'

const temporaryStore = contextStores()
const now = Date.parse('2026-12-21T12:00:00Z')

it('marks a repository and its events unavailable when the returned repository id does not match', async () => {
  const { store, target } = temporaryStore(() => '2026-12-21T12:00:00Z')
  const event = opening()
  store.update({ events: [event] })
  const calls: Call[] = []

  const result = await backfillContext(
    store,
    fakeClient(
      {
        '/repos/example/project': publicRepo(999, 'example/project'),
      },
      calls,
    ),
    undefined,
    now,
  )

  expect(result.exitCode).toBe(0)
  expect(result.summary).toMatchObject({
    captured: 0,
    unavailable: 1,
    pending: 0,
    repositories: { refreshed: 0, unavailable: 1, pending: 0 },
  })
  expect(calls).toEqual([{ path: '/repos/example/project', authenticated: false }])
  store.prepare(target)
  expect(store.read().sources).toEqual([])
})

it('fetches event details under the current full_name after a repository rename', async () => {
  const { store, target } = temporaryStore(() => '2026-12-21T12:00:00Z')
  const event = opening({
    repository: { id: 42, name: 'example/old' },
    url: 'https://github.com/example/old/pull/7',
  })
  store.update({ events: [event] })
  const calls: Call[] = []

  const result = await backfillContext(
    store,
    fakeClient(
      {
        '/repos/example/old': publicRepo(42, 'example/new'),
        '/repos/example/new/pulls/7': { number: 7, user: renan, body: 'Moved repo PR' },
      },
      calls,
    ),
    undefined,
    now,
  )

  expect(result.exitCode).toBe(0)
  expect(result.summary).toMatchObject({
    captured: 1,
    unavailable: 0,
    pending: 0,
    repositories: { refreshed: 1 },
  })
  expect(calls).toEqual([
    { path: '/repos/example/old', authenticated: false },
    { path: '/repos/example/new/pulls/7', authenticated: true },
  ])
  store.prepare(target)
  expect(details(target)).toEqual([
    expect.objectContaining({ id: event.id, kind: 'pr', text: 'Moved repo PR' }),
  ])
})

it('rejects mismatched or userless detail records as unavailable without storing them', async () => {
  const { store } = temporaryStore(() => '2026-12-21T12:00:00Z')
  const wrongNumber = opening({ id: 'repo:42:pr_opened:7', resource: { number: 7 } })
  const missingUser = opening({
    id: 'repo:42:pr_opened:8',
    resource: { number: 8 },
    url: 'https://github.com/example/project/pull/8',
  })
  store.update({ events: [wrongNumber, missingUser] })

  const result = await backfillContext(
    store,
    fakeClient(
      {
        '/repos/example/project': publicRepo(42, 'example/project'),
        '/repos/example/project/pulls/7': { number: 999, user: renan, body: 'Wrong PR' },
        '/repos/example/project/pulls/8': { number: 8, body: 'Missing user' },
      },
      [],
    ),
    undefined,
    now,
  )

  expect(result.exitCode).toBe(0)
  expect(result.summary).toMatchObject({
    captured: 0,
    unavailable: 2,
    pending: 0,
    repositories: { refreshed: 1 },
  })
  const sources = store.read().sources
  expect(sources.map((capture) => capture.identity)).toEqual(['/repos/example/project'])
})

it('fetches a shared resource once across different local days and stores day-partitioned captures', async () => {
  const { store, target } = temporaryStore(() => '2026-12-21T12:00:00Z')
  const opened = opening({
    id: 'repo:42:pr_opened:7',
    localDate: '2026-11-29',
    timestamp: '2026-11-29T12:00:00Z',
  })
  const merged = opening({
    id: 'repo:42:pr_merged:7',
    type: 'pr_merged',
    localDate: '2026-11-30',
    timestamp: '2026-11-30T12:00:00Z',
  } as Partial<TimelineEvent>)
  store.update({ events: [opened, merged] })
  const calls: Call[] = []

  const result = await backfillContext(
    store,
    fakeClient(
      {
        '/repos/example/project': publicRepo(42, 'example/project'),
        '/repos/example/project/pulls/7': {
          number: 7,
          user: renan,
          body: 'Shared PR body',
        },
      },
      calls,
    ),
    undefined,
    now,
  )

  expect(result.exitCode).toBe(0)
  expect(result.summary).toMatchObject({ captured: 2, unavailable: 0, pending: 0 })
  expect(
    calls.filter((call) => call.path === '/repos/example/project/pulls/7'),
  ).toHaveLength(1)
  const detailCaptures = store
    .read()
    .sources.filter((capture) => capture.identity === '/repos/example/project/pulls/7')
  expect(detailCaptures.map((capture) => capture.day).sort()).toEqual([
    '2026-11-29',
    '2026-11-30',
  ])
  store.prepare(target)
  expect(details(target).map((detail) => detail.id)).toEqual([merged.id, opened.id])
})

it('returns exitCode 2 without persisting pending state on transient backfill failures and formats summaryLine', async () => {
  const { store } = temporaryStore(() => '2026-12-21T12:00:00Z')
  const first = opening({ id: 'repo:42:pr_opened:7', resource: { number: 7 } })
  const second = opening({
    id: 'repo:43:pr_opened:1',
    repository: { id: 43, name: 'example/second' },
    resource: { number: 1 },
    url: 'https://github.com/example/second/pull/1',
  })
  store.update({ events: [first, second] })

  const result = await backfillContext(
    store,
    fakeClient(
      {
        '/repos/example/project': publicRepo(42, 'example/project'),
      },
      [],
      {
        statuses: {
          '/repos/example/project/pulls/7': 500,
          '/repos/example/second': 500,
        },
      },
    ),
    undefined,
    now,
  )

  expect(result.exitCode).toBe(2)
  expect(result.summary).toEqual({
    captured: 0,
    unavailable: 0,
    notAuthored: 0,
    pending: 2,
    repositories: { refreshed: 1, unavailable: 0, pending: 1 },
  })
  expect(summaryLine(result.summary)).toBe(
    'Context: 0 captured, 0 unavailable, 0 not authored by the subject, 2 pending; repositories: 1 refreshed, 0 unavailable, 1 pending.',
  )
  const context = store.read().manifest.context
  expect(context?.pending ?? []).toEqual([])
  expect(context?.pendingRepositories).toBeUndefined()
})
