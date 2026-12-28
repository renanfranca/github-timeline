import { expect, it } from 'vitest'

import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { json, renan, repo } from '../fixtures/public-activity'
import {
  day,
  searchBody,
  syncRouteClient,
  syncStore,
  watchEvent,
} from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-official-identity-')
const firstRun = Date.parse('2026-12-19T12:00:00Z')
const secondRun = Date.parse('2026-12-20T12:00:00Z')

const openedHit = {
  number: 7,
  user: renan,
  title: 'Seed improvement',
  created_at: '2026-12-19T13:46:12Z',
  repository_url: 'https://api.github.com/repos/example/project',
}
const openedRecord = {
  id: '700',
  type: 'PullRequestEvent',
  actor: renan,
  repo: { id: 42, name: 'example/project' },
  created_at: '2026-12-19T13:46:11Z',
  payload: { action: 'opened', number: 7, pull_request: { number: 7 } },
}
const earlierStar = watchEvent('600', '2026-12-18T12:00:00Z')

function sourcesClient(feed: unknown[], hits: unknown[], repository: unknown = repo) {
  return syncRouteClient((url, call) => {
    if (url.pathname.endsWith('/events/public')) return json(feed)
    if (url.pathname === '/repos/example/project') return json(repository)
    const openings = call.query.includes('is:pr ') && call.query.includes('created:')
    return openings ? json(searchBody(hits)) : undefined
  }).client
}

async function storeKnowingTheRepository(): Promise<SnapshotStore> {
  const store = syncStore(temporaryRoot())
  await synchronize(store, sourcesClient([earlierStar], []), 'recent', { now: firstRun })
  return store
}

it('records one action when its sources disagree about the second it happened', async () => {
  const store = await storeKnowingTheRepository()

  const result = await synchronize(
    store,
    sourcesClient([openedRecord, earlierStar], [openedHit]),
    'recent',
    { now: secondRun },
  )

  expect(result.failed).toBe(false)
  expect(result.snapshot.events).toMatchObject([
    {
      id: 'repo:42:pr_opened:7',
      timestamp: '2026-12-19T13:46:12Z',
      sourceRefs: [
        { source: 'rest-events', id: '700' },
        { source: 'rest-search', id: 'pr_opened:7' },
      ],
    },
    { type: 'star' },
  ])
})

it('keeps an action removed when another source dates it one second earlier', async () => {
  const store = await storeKnowingTheRepository()
  await synchronize(store, sourcesClient([earlierStar], [openedHit]), 'recent', {
    now: secondRun,
  })
  store.remove('repo:42:pr_opened:7')

  const result = await synchronize(
    store,
    sourcesClient([openedRecord, earlierStar], []),
    day('2026-12-19'),
    { now: secondRun },
  )

  expect(result.failed).toBe(false)
  expect(result.snapshot.events.map((event) => event.id)).toEqual(['event:600'])
})

it('separates a repository that reused the name of a known one', async () => {
  const store = await storeKnowingTheRepository()

  const result = await synchronize(
    store,
    sourcesClient([earlierStar], [openedHit], { ...repo, id: 43 }),
    'recent',
    { now: secondRun },
  )

  expect(result.failed).toBe(false)
  expect(result.snapshot.events.map((event) => event.id)).toEqual([
    'repo:43:pr_opened:7',
    'event:600',
  ])
})
