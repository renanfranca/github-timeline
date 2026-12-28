import { expect, it } from 'vitest'

import {
  KnownEvents,
  logicalHash,
  removalHashes,
} from '../../scripts/timeline/known-events'
import { normalizeEvent } from '../../scripts/timeline/normalize'
import type { NormalizedEvent } from '../../scripts/timeline/normalize'
import type { TimelineEvent } from '../../src/timeline/events'
import {
  completeRecords,
  feedRecord,
  publishedTypes,
  recordedAt,
  type FeedRecord,
  type PublishedType,
} from '../fixtures/feed-records'
import { profile, renan } from '../fixtures/public-activity'
import { routedClient } from '../fixtures/routed-client'

const publishedText = 'Published text'

async function published(type: PublishedType): Promise<TimelineEvent> {
  const { client } = routedClient()
  const { events } = await normalizeEvent(client, completeRecords[type], 'rest-events')
  return { ...events[0], subject: publishedText }
}

async function replayed(
  record: FeedRecord,
  known: KnownEvents,
): Promise<NormalizedEvent & { paths: string[] }> {
  const { client, paths } = routedClient()
  const result = await normalizeEvent(client, record, 'gharchive', { known })
  return { ...result, paths }
}

function withPayload(type: PublishedType, payload: Record<string, unknown>): FeedRecord {
  const record = completeRecords[type]
  return { ...record, payload: { ...record.payload, ...payload } }
}

it.each(publishedTypes)('reuses a published %s seen in another source', async (type) => {
  const event = await published(type)

  const { events, gaps, paths } = await replayed(
    completeRecords[type],
    new KnownEvents([event]),
  )

  expect(events).toEqual([
    {
      ...event,
      sourceRefs: [
        { source: 'gharchive', id: '800' },
        { source: 'rest-events', id: '800' },
      ],
    },
  ])
  expect(event.type).toBe(type)
  expect([gaps, paths]).toEqual([[], []])
})

it.each(publishedTypes)('omits a removed %s seen in another source', async (type) => {
  const known = new KnownEvents([], removalHashes(await published(type)))

  const { events, gaps, paths } = await replayed(completeRecords[type], known)

  expect([events, gaps, paths]).toEqual([[], [], []])
})

it.each([
  'pr_opened' as const,
  'pr_merged' as const,
  'issue_opened' as const,
  'review' as const,
  'review_comment' as const,
  'issue_comment' as const,
])('omits a removed %s from an unnumbered record by when it happened', async (type) => {
  const known = new KnownEvents([], removalHashes(await published(type)))
  const unnumbered = {
    ...completeRecords[type],
    id: '801',
    repo: { name: 'example/project' },
  }

  const { events, gaps } = await replayed(unnumbered, known)

  expect([events, gaps]).toEqual([[], []])
})

it.each([
  ['push' as const, 'branch', { ref: 'refs/heads/other' }],
  ['push' as const, 'start', { before: '3'.repeat(40) }],
  ['push' as const, 'end', { head: '3'.repeat(40) }],
  ['ref_created' as const, 'kind', { ref_type: 'tag' }],
  ['ref_created' as const, 'name', { ref: 'other' }],
  ['release' as const, 'number', { release: { id: 26, name: 'Version 2' } }],
  [
    'pr_closed' as const,
    'number',
    { number: 9, pull_request: { title: 'Other', merged: false } },
  ],
  ['issue_closed' as const, 'number', { issue: { number: 9, title: 'Other issue' } }],
])('publishes a %s again when its %s changed', async (type, _, payload) => {
  const known = new KnownEvents([await published(type)])

  const { events } = await replayed(withPayload(type, payload), known)

  expect(events).toHaveLength(1)
  expect(events[0].type).toBe(type)
  expect(events[0].subject).not.toBe(publishedText)
})

it.each([
  ['push' as const, { before: null, head: null }],
  ['ref_created' as const, { ref: null, ref_type: null }],
  ['release' as const, { release: {} }],
  ['release' as const, { release: null }],
])('reuses a published %s whose new record lacks %o', async (type, payload) => {
  const known = new KnownEvents([await published(type)])

  const { events, gaps } = await replayed(withPayload(type, payload), known)

  expect(events.map((event) => event.subject)).toEqual([publishedText])
  expect(gaps).toEqual([])
})

it('does not reuse a merge whose author differs', async () => {
  const known = new KnownEvents([
    { ...(await published('pr_merged')), author: { id: 100, login: 'someone' } },
  ])

  const { events } = await replayed(completeRecords.pr_merged, known)

  expect(events.map((event) => event.subject)).toEqual(['Pull title'])
})

it('names a renamed repository as the published event does', async () => {
  const renamed = {
    ...(await published('push')),
    repository: { id: 42, name: 'example/renamed' },
  }
  const sha = 'ab'.repeat(20)
  const known = new KnownEvents([renamed])

  const { paths } = await replayed(withPayload('push', { commits: [{ sha }] }), known)

  expect(paths).toEqual(['/repos/example/renamed/commits/' + sha])
})

it('omits an event that was removed under the published repository name', async () => {
  const event = {
    ...(await published('pr_opened')),
    id: 'repo:example/renamed:pr_opened:7',
    repository: { name: 'example/renamed' },
  }
  const known = new KnownEvents([event], [logicalHash(event.id)])
  const record = { ...completeRecords.pr_opened, repo: { name: 'example/project' } }

  const { events, paths } = await replayed(record, known)

  expect([events, paths]).toEqual([[], []])
})

it('ignores unreadable fields that the closing of an issue does not need', async () => {
  const issue = { number: 8, id: null, title: 'Issue title', created_at: 'long ago' }

  const { events } = await replayed(
    feedRecord('IssuesEvent', { action: 'closed', issue }),
    new KnownEvents(),
  )

  expect(events[0]).toMatchObject({ type: 'issue_closed', timestamp: recordedAt })
})

it('asks how a pull request was closed before reusing a published closing', async () => {
  const known = new KnownEvents([await published('pr_closed')])
  const unclear = withPayload('pr_closed', { pull_request: { number: 7, title: 'T' } })

  const { gaps, paths } = await replayed(unclear, known)

  expect(gaps).toEqual(['unverified-pr-transition'])
  expect(paths).toEqual(['/repos/example/project/pulls/7'])
})

it('reports an unsupported action even when its record was removed', async () => {
  const known = new KnownEvents([], [logicalHash('event:800')])

  const { gaps } = await replayed(withPayload('star', { action: 'ended' }), known)

  expect(gaps).toEqual(['unsupported-event'])
})

it.each([[{ id: null }], [{}]])('looks up an archived actor with %o', async (id) => {
  const { client, paths } = routedClient({ '/users/renanfranca': profile })
  const record = { ...completeRecords.star, actor: { ...id, login: 'RenanFranca' } }

  const { events } = await normalizeEvent(client, record, 'gharchive')

  expect(events[0].actor).toEqual(renan)
  expect(paths).toEqual(['/users/renanfranca'])
})
