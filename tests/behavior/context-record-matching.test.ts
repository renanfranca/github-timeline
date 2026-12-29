import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import type { Capture } from '../../scripts/timeline/adapters/source-store'
import type { TimelineEvent } from '../../src/timeline/events'
import { action, project } from '../fixtures/context-activity'
import { capture, contextStores, details, renan } from '../fixtures/context-store'

const temporaryStore = contextStores()
const sha = 'c'.repeat(40)
const commit = action('commit', { sha })
const issue = action('issue_opened', { number: 3 })
const written = { user: renan, body: 'Text' }

function publishedDetails(
  events: TimelineEvent[],
  captures: Capture[],
): Record<string, unknown>[] {
  const { store, target } = temporaryStore()
  store.update({ events, captures })
  store.prepare(target)
  return existsSync(join(target, 'details')) ? details(target) : []
}

function textOf(event: TimelineEvent, record: Record<string, unknown>): unknown {
  return publishedDetails([event], [capture([event], record)])[0]?.text
}

it.each(['pr_closed', 'pr_reopened', 'issue_closed', 'issue_reopened'] as const)(
  'publishes the description of the resource behind %s',
  (type) => {
    expect(textOf(action(type, { number: 7 }), { number: 7, ...written })).toBe('Text')
  },
)

it.each<[string, TimelineEvent, Record<string, unknown>]>([
  ['another number', issue, { number: 4, ...written }],
  [
    'another identifier',
    action('release', { id: 8 }),
    { id: 9, author: renan, body: 'x' },
  ],
  ['no body', issue, { number: 3, user: renan }],
  ['a body that is not text', issue, { number: 3, user: renan, body: 12 }],
  ['an author without a number', issue, { number: 3, user: {}, body: 'x' }],
  ['another commit', commit, { sha: 'd'.repeat(40), commit: { message: 'x' } }],
  ['a commit without a message', commit, { sha, commit: { message: 12 } }],
  ['commits that are not a list', commit, { commits: { sha, message: 'x' } }],
  ['a payload that is not a record', issue, { payload: '[1]' }],
])('publishes no text from a record with %s', (_, event, record) => {
  expect(textOf(event, record)).toBeUndefined()
})

it('publishes no text for an action that has none', () => {
  const star = action('star', {} as TimelineEvent['resource'])

  expect(publishedDetails([star], [capture([star], written)])).toEqual([])
})

it('finds a commit by its hash, in any letter case, among others of a push', () => {
  const commits = [
    { sha: 'a'.repeat(40), message: 'Other' },
    { sha: 'C'.repeat(40), message: 'Mine' },
  ]

  expect(textOf(commit, { payload: { commits } })).toBe('Mine')
  expect(textOf(action('commit', { sha: 'C'.repeat(40) }), { commits })).toBe('Mine')
})

it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
  ['both', { path: 'a.ts', line: 2, original_line: 1 }, { path: 'a.ts', line: 2 }],
  ['a path that is not text', { path: 12, line: 2 }, { line: 2 }],
  ['a blank path', { path: '  ', line: 2 }, { line: 2 }],
  [
    'lines that are not positions',
    { path: 'a.ts', line: -1, original_line: '3' },
    { path: 'a.ts' },
  ],
  ['a fractional line', { line: 1.5 }, {}],
  ['a zero line', { line: 0 }, {}],
])('tells where a review comment was made from %s', (_, place, expected) => {
  const comment = action('review_comment', { number: 7, id: 601 })

  const [detail] = publishedDetails(
    [comment],
    [capture([comment], { id: 601, ...written, ...place })],
  )

  const { path, line } = detail
  expect({ path, line }).toEqual({ path: undefined, line: undefined, ...expected })
})

it('gives no place to other comments', () => {
  const comment = action('issue_comment', { number: 7, id: 501 })
  const record = { id: 501, ...written, path: 'a.ts', line: 2 }

  const [detail] = publishedDetails([comment], [capture([comment], record)])

  expect(Object.keys(detail)).toEqual(['id', 'kind', 'text', 'capturedAt'])
})

it('marks as cut only a text that passes the limit', () => {
  const comment = action('issue_comment', { number: 7, id: 501 })
  const cutFor = (length: number): unknown =>
    publishedDetails(
      [comment],
      [capture([comment], { id: 501, user: renan, body: 'a'.repeat(length) })],
    )[0].truncated

  expect([cutFor(20_000), cutFor(20_001)]).toEqual([undefined, true])
})

it('uses the record captured first, not the one stored first', () => {
  const described = (identity: string, body: string, capturedAt: string): Capture =>
    capture([issue], { number: 3, user: renan, body }, { identity, capturedAt })

  const [detail] = publishedDetails(
    [issue],
    [
      described('1', 'Later', '2026-12-02T00:00:00Z'),
      described('2', 'First', '2026-12-01T00:00:00Z'),
      described('3', 'Last', '2026-12-03T00:00:00Z'),
    ],
  )

  expect(detail.text).toBe('First')
})

it('chooses by content among records captured at the same time', () => {
  const { store, target } = temporaryStore()
  const captures = ['a', 'b', 'c', 'd', 'e'].map((body) =>
    capture([issue], { number: 3, user: renan, body }, { identity: body }),
  )
  const { sources } = store.update({ events: [issue], captures })
  const [first] = [...sources].sort((a, b) => (a.digest < b.digest ? -1 : 1))

  store.prepare(target)

  expect(details(target)[0].text).toBe(first.record.body)
})

it('ignores the letter case of a repository without a number', () => {
  const shown = action('issue_opened', { number: 3 }, { name: 'Example/Project' })
  const captured = action('issue_opened', { number: 3 }, { name: 'example/project' })

  const [detail] = publishedDetails(
    [shown],
    [capture([captured], { number: 3, ...written })],
  )

  expect(detail.text).toBe('Text')
})

it('keeps the texts of equal numbers in two repositories apart', () => {
  const other = action('issue_opened', { number: 3 }, { ...project, id: 43 })

  const published = publishedDetails(
    [issue, other],
    [
      capture([issue], { number: 3, user: renan, body: 'One' }),
      capture([other], { number: 3, user: renan, body: 'Two' }),
    ],
  )

  expect(published.map((detail) => detail.text)).toEqual(['One', 'Two'])
})
