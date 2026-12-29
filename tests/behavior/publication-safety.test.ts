import { expect, it } from 'vitest'

import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { normalizeEvent } from '../../scripts/timeline/normalize'
import { synchronize } from '../../scripts/timeline/synchronize'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { publicRepo } from '../fixtures/context-github-fakes'
import { githubClient, reply } from '../fixtures/github-routes'
import { pr, profile, renan } from '../fixtures/public-activity'
import {
  interval,
  searchBody,
  syncRouteClient,
  syncStore,
  watchEvent,
} from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-publication-')
const november = interval('2026-11-01', '2026-11-30')
const now = Date.parse('2026-12-01T10:00:00Z')
const hidden = { private: true, visibility: 'private' }

it('withholds initially private resources even with authenticated transport', async () => {
  const { client } = githubClient({
    '/repos/example/private': publicRepo(43, 'example/private', hidden),
  })
  const star = watchEvent('1', '2026-11-30T00:00:00Z', {
    public: false,
    repo: { id: 43, name: 'example/private' },
  })

  await expect(normalizeEvent(client, star, 'gharchive')).rejects.toThrow(
    'Public resource',
  )
})

it('retains confirmed history when unrelated acquisition fails', async () => {
  const store = syncStore(temporaryRoot())
  store.update({ events: [opening()] })
  const { client, calls } = githubClient({
    '/users/renanfranca': profile,
    '/repos/example/project': publicRepo(42, 'example/project', hidden),
    '*': reply(503),
  })

  const result = await synchronize(store, client, november, { now })

  expect(result.failed).toBe(true)
  expect(calls.map(({ path }) => path)).not.toContain('/repos/example/project')
  const { events, manifest } = store.validate()
  expect(events).toEqual([opening()])
  expect(manifest.months[0].coverage.map(({ status }) => status)).toContain('partial')
})

const previous = opening({ sourceRefs: [{ source: 'rest-events', id: '900' }] })

// Search and the feed repeat a known opening, whose pull request was merged later.
const knownOpening = () =>
  syncRouteClient({
    '*/events/public': [
      watchEvent('900', previous.timestamp, {
        type: 'PullRequestEvent',
        payload: { action: 'opened', number: 7, pull_request: { number: 7 } },
      }),
    ],
    '/search/issues is:pr': searchBody([
      {
        number: 7,
        user: renan,
        created_at: previous.timestamp,
        pull_request: { merged_at: pr.merged_at },
        repository_url: 'https://api.github.com/repos/example/project',
      },
    ]),
    '/repos/example/project/pulls/7': { ...pr, title: 'Changed title' },
  })

const repositoryPaths = (calls: { path: string }[]) =>
  calls.map(({ path }) => path).filter((path) => path.startsWith('/repos/'))

const ofType = (events: TimelineEvent[], type: string) =>
  events.filter((event) => event.type === type)

it('reuses known Search and Events identities without details while verifying a distinct merge', async () => {
  const store = syncStore(temporaryRoot())
  store.update({ events: [previous] })
  const { client, calls } = knownOpening()

  const { failed, snapshot } = await synchronize(store, client, november, { now })

  expect(failed).toBe(false)
  const sourceRefs = [
    { source: 'rest-events', id: '900' },
    { source: 'rest-search', id: 'pr_opened:7' },
  ]
  expect(ofType(snapshot.events, 'pr_opened')).toEqual([{ ...previous, sourceRefs }])
  expect(ofType(snapshot.events, 'pr_merged')).toMatchObject([
    { actor: { id: 99 }, relationship: 'accepted_pr' },
  ])
  // Acquisition identifies the repository once and verifies only the distinct merge, whose
  // detail the inline context asks for again because this fixture has no description field.
  expect(repositoryPaths(calls)).toEqual([
    '/repos/example/project',
    '/repos/example/project/pulls/7',
    '/repos/example/project/pulls/7',
  ])
})

it('keeps a removed known opening out of the next synchronization', async () => {
  const root = temporaryRoot()
  const store = syncStore(root)
  store.update({ events: [previous] })
  await synchronize(store, knownOpening().client, november, { now })
  store.remove(previous.id)
  const { client, calls } = knownOpening()

  const replay = await synchronize(new SnapshotStore(root), client, november, { now })

  expect(replay.failed).toBe(false)
  expect(replay.snapshot.events.map((event) => event.type)).toEqual(['pr_merged'])
  expect(repositoryPaths(calls)).toEqual(['/repos/example/project'])
  expect(replay.context).toMatchObject({
    captured: 0,
    pending: 0,
    repositories: { refreshed: 1 },
  })
})
