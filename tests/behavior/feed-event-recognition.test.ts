import { expect, it } from 'vitest'

import { KnownEvents, removalHashes } from '../../scripts/timeline/known-events'
import { completeRecords, publishedTypes } from '../fixtures/feed-records'
import {
  published,
  publishedText,
  replayed,
  withPayload,
} from '../fixtures/published-feed'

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
