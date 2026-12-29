import { expect, it } from 'vitest'

import type { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { backfillContext } from '../../scripts/timeline/context'
import { captureContext } from '../../scripts/timeline/context-capture'
import type { Source, TimelineEvent } from '../../src/timeline/events'
import { action, project } from '../fixtures/context-activity'
import { fakeClient, publicRepo } from '../fixtures/context-github-fakes'
import { contextStores, renan } from '../fixtures/context-store'

const temporaryStore = contextStores()
const now = Date.parse('2026-12-21T12:00:00Z')
const repositoryPath = '/repos/example/project'
const issue = action('issue_opened', { number: 3 })
const issueReply = { number: 3, user: renan, body: 'Text' }

function newStore(events: TimelineEvent[]): SnapshotStore {
  let minutes = 0
  const { store } = temporaryStore(() => new Date(now + 60_000 * minutes++).toISOString())
  store.update({ events })
  return store
}

const dated = (event: TimelineEvent, day: string, source: Source): TimelineEvent => ({
  ...event,
  localDate: day,
  timestamp: day + 'T12:00:00Z',
  sourceRefs: [{ ...event.sourceRefs[0], source }],
})

it.each<[string, Record<string, unknown>]>([
  ['not public', { public: false }],
  ['inside a private one', { repository: { private: true } }],
  ['of another number', { id: 43 }],
  ['without public metadata', { full_name: undefined }],
])('withholds the resources of a repository that is %s', async (_, record) => {
  const store = newStore([issue])
  const { lastUpdated } = store.read().manifest
  const reply = { ...publicRepo(42, 'example/project'), ...record }

  const { snapshot, summary } = await backfillContext(
    store,
    fakeClient({ [repositoryPath]: reply }, []),
    undefined,
    now,
  )

  expect([summary.unavailable, summary.repositories.unavailable]).toEqual([1, 1])
  expect([snapshot.sources, snapshot.manifest.lastUpdated]).toEqual([[], lastUpdated])
  expect(Object.values(snapshot.manifest.context!.unavailable)).toEqual([
    new Date(now).toISOString(),
  ])
})

it('accepts any public number for a repository known only by name', async () => {
  const unnumbered = action('issue_opened', { number: 3 }, { name: 'example/project' })
  const responses = {
    [repositoryPath]: publicRepo(77, 'example/project'),
    [repositoryPath + '/issues/3']: issueReply,
  }

  const { summary } = await backfillContext(
    newStore([unnumbered]),
    fakeClient(responses, []),
    undefined,
    now,
  )

  expect([summary.captured, summary.repositories.refreshed]).toEqual([1, 1])
})

it('updates the time of the last change only when something was captured', async () => {
  const store = newStore([issue])
  const before = store.read().manifest.lastUpdated
  const run = async (statuses: Record<string, number>): Promise<string | null> => {
    const responses = {
      [repositoryPath]: publicRepo(42, 'example/project'),
      [repositoryPath + '/issues/3']: issueReply,
    }
    const options = { events: [issue], repositories: [], recordPending: true, now }
    const client = fakeClient(responses, [], { statuses })
    const { snapshot } = await captureContext(store, store.read(), client, options)
    return snapshot.manifest.lastUpdated
  }

  expect(await run({ [repositoryPath]: 500 })).toBe(before)
  expect(await run({ [repositoryPath]: 404 })).toBe(before)
  expect(store.read().manifest.context?.repositories).not.toEqual({})
})

// The repository first and then the days of its issue.
const placeOf = ({ identity, day }: { identity: string; day: string }): string =>
  identity + ' ' + day

it('stores each day with its own actions, under the source that told them', async () => {
  const opened = dated(issue, '2026-11-28', 'rest-events')
  const closed = dated(action('issue_closed', { number: 3 }), '2026-11-29', 'gharchive')
  const other = dated(
    action('issue_opened', { number: 1 }, { id: 43, name: 'example/other' }),
    '2026-11-30',
    'rest-search',
  )
  const store = newStore([opened, closed, other])
  const responses = {
    [repositoryPath]: publicRepo(42, 'example/project'),
    [repositoryPath + '/issues/3']: issueReply,
  }
  const options = {
    events: [opened, closed],
    repositories: [],
    recordPending: false,
    now,
  }

  const { snapshot } = await captureContext(
    store,
    store.read(),
    fakeClient(responses, []),
    options,
  )

  const [event, ...details] = [...snapshot.sources].sort((a, b) =>
    placeOf(a).localeCompare(placeOf(b)),
  )
  expect([event.source, event.events]).toEqual(['rest-events', []])
  expect(
    details.map(({ day, source, events }) => [day, source, events.map(({ id }) => id)]),
  ).toEqual([
    ['2026-11-28', 'rest-events', [opened.id]],
    ['2026-11-29', 'gharchive', [closed.id]],
  ])
})

it.each<[string, TimelineEvent[], Source]>([
  ['the actions to describe', [dated(issue, '2026-11-28', 'rest-events')], 'rest-events'],
  ['the stored actions', [], 'gharchive'],
])('stores a repository under the source of %s', async (_, events, source) => {
  const unrelated = action(
    'issue_opened',
    { number: 1 },
    { id: 43, name: 'example/other' },
  )
  const latest = dated(action('issue_opened', { number: 9 }), '2026-11-29', 'gharchive')
  const store = newStore([
    dated(unrelated, '2026-11-30', 'rest-search'),
    latest,
    dated(issue, '2026-11-28', 'rest-events'),
  ])
  const responses = { [repositoryPath]: publicRepo(42, 'example/project') }
  const options = { events, repositories: [project], recordPending: false, now }

  const { snapshot } = await captureContext(
    store,
    store.read(),
    fakeClient(responses, []),
    options,
  )

  expect(snapshot.sources.map((capture) => capture.source)).toEqual([source])
})
