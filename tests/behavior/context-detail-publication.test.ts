import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import type { Capture } from '../../scripts/timeline/adapters/source-store'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { action } from '../fixtures/context-activity'
import {
  capture,
  contextStores,
  maintainer,
  read,
  renan,
} from '../fixtures/context-store'
import { publishedDetails } from '../fixtures/published-details'

const temporaryStore = contextStores()
const capturedAt = '2026-11-30T13:00:00Z'
const detailFile = 'details/2026/2026-11.json'
const authored = opening()
const merged = opening({
  id: 'repo:42:pr_merged:8',
  type: 'pr_merged',
  timestamp: '2026-11-30T15:00:00Z',
  resource: { number: 8 },
  url: 'https://github.com/example/project/pull/8',
  sourceRefs: [{ source: 'rest-search', id: 'pr_merged:8' }],
})

function publishedPullRequests() {
  const { store, target } = temporaryStore()
  const own = { number: 7, user: renan, body: 'Adds the **timeline**.' }
  const foreign = {
    number: 8,
    user: maintainer,
    merged_by: renan,
    body: 'Maintainer text',
  }
  const later = { capturedAt: '2026-11-30T16:00:00Z' }
  store.update({
    events: [authored, merged],
    captures: [capture([authored], own), capture([merged], foreign, later)],
  })
  store.prepare(target)
  return { store, target }
}

it('publishes the description of an authored PR and withholds the one of someone else', () => {
  const { target } = publishedPullRequests()

  expect(read(target, detailFile)).toEqual({
    version: 2,
    month: '2026-11',
    details: [
      { id: authored.id, kind: 'pr', text: 'Adds the **timeline**.', capturedAt },
    ],
  })
  expect(readFileSync(join(target, detailFile), 'utf8')).not.toContain('Maintainer text')
})

it('points to the published texts from the manifest and from each action', () => {
  const { store, target } = publishedPullRequests()

  const manifest = read(target, 'manifest.json')
  const monthly = read(target, '2026/2026-11.json')
  const events = monthly.events as { id: string; details?: true }[]
  expect([manifest.version, monthly.version]).toEqual([2, 2])
  expect(manifest.months[0].details).toMatchObject({ filename: detailFile, count: 1 })
  expect(events.map((event) => [event.id, event.details])).toEqual([
    [merged.id, undefined],
    [authored.id, true],
  ])
  expect(existsSync(join(target, 'repositories.json'))).toBe(true)
  expect(store.validatePublic(target)).toMatch(/^[a-f0-9]{64}$/)
})

const sha = 'a'.repeat(40)
type Extraction = {
  origin: string
  event: TimelineEvent
  record: Capture['record']
  overrides?: Partial<Capture>
  detail: object
}

it.each<Extraction>([
  {
    origin: 'a comment in the payload of an event about the issue of someone else',
    event: action('issue_comment', { number: 3, id: 501 }),
    record: {
      id: '9001',
      type: 'IssueCommentEvent',
      payload: {
        issue: { number: 3, user: maintainer, body: 'Issue body by someone else' },
        comment: { id: 501, user: renan, body: 'Subject comment' },
      },
    },
    overrides: { source: 'rest-events' },
    detail: { kind: 'issue_comment', text: 'Subject comment' },
  },
  {
    origin: 'a review comment, with its place in the file',
    event: action('review_comment', { number: 7, id: 601 }),
    record: {
      id: 601,
      user: renan,
      body: 'Rename this',
      path: 'src/app.ts',
      line: null,
      original_line: 12,
    },
    overrides: { kind: 'detail' },
    detail: { kind: 'review_comment', text: 'Rename this', path: 'src/app.ts', line: 12 },
  },
  {
    origin: 'a commit in the payload of a push',
    event: action('commit', { sha }),
    record: {
      id: '9002',
      type: 'PushEvent',
      payload: { commits: [{ sha, message: 'Subject line\n\nBody paragraph' }] },
    },
    overrides: { source: 'rest-events' },
    detail: { kind: 'commit', text: 'Subject line\n\nBody paragraph' },
  },
  {
    origin: 'a commit found by Search',
    event: action('commit', { sha }),
    record: { sha, author: renan, commit: { message: 'Search commit message' } },
    detail: { kind: 'commit', text: 'Search commit message' },
  },
])('publishes the text of $origin', ({ event, record, overrides, detail }) => {
  expect(publishedDetails([event], [capture([event], record, overrides)])).toEqual([
    { id: event.id, capturedAt, ...detail },
  ])
})

it.each<[string, TimelineEvent, Capture['record']]>([
  [
    'a blank review',
    action('review', { number: 7, id: 701, outcome: 'APPROVED' }),
    { id: 701, user: renan, body: '   ' },
  ],
  [
    'a release by someone else',
    action('release', { id: 801, tag: 'v1' }),
    { id: 801, author: maintainer, body: 'Release notes by maintainer' },
  ],
])('publishes no text of %s', (_, event, record) => {
  const stored = capture([event], record, { kind: 'detail' })

  expect(publishedDetails([event], [stored])).toEqual([])
})
