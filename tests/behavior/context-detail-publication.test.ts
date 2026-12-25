import { expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { capture, contextStores, details, maintainer, read, renan } from '../fixtures/context-store'

const temporaryStore = contextStores()

it('publishes a subject-authored PR description and withholds the description of a PR authored by someone else', () => {
  const { store, target } = temporaryStore()
  const authored = opening()
  const merged = opening({
    id: 'repo:42:pr_merged:8', type: 'pr_merged', timestamp: '2026-11-30T15:00:00Z', resource: { number: 8 },
    url: 'https://github.com/example/project/pull/8', sourceRefs: [{ source: 'rest-search', id: 'pr_merged:8' }],
  })
  store.update({ events: [authored, merged], captures: [
    capture([authored], { number: 7, user: renan, body: 'Adds the **timeline**.' }),
    capture([merged], { number: 8, user: maintainer, merged_by: renan, body: 'Maintainer text' }, { capturedAt: '2026-11-30T16:00:00Z' }),
  ] })

  store.prepare(target)

  const manifest = read(target, 'manifest.json')
  expect(manifest.version).toBe(2)
  expect(manifest.months[0].details).toMatchObject({ filename: 'details/2026/2026-11.json', count: 1 })
  const monthly = read(target, '2026/2026-11.json')
  expect(monthly.version).toBe(2)
  expect(monthly.events.map((event: { id: string; details?: true }) => [event.id, event.details])).toEqual([
    [merged.id, undefined], [authored.id, true],
  ])
  expect(read(target, 'details/2026/2026-11.json')).toEqual({ version: 2, month: '2026-11', details: [
    { id: authored.id, kind: 'pr', text: 'Adds the **timeline**.', capturedAt: '2026-11-30T13:00:00Z' },
  ] })
  expect(readFileSync(join(target, 'details/2026/2026-11.json'), 'utf8')).not.toContain('Maintainer text')
  expect(existsSync(join(target, 'repositories.json'))).toBe(true)
  expect(store.validatePublic(target)).toMatch(/^[a-f0-9]{64}$/)
})

it('extracts subject text from event payloads, comment details, commit records and releases by authorship', () => {
  const { store, target } = temporaryStore()
  const sha = 'a'.repeat(40)
  const searchSha = 'b'.repeat(40)
  const base = { timestamp: '2026-11-30T12:00:00Z', url: 'https://github.com/example/project' }
  const comment = opening({ ...base, id: 'repo:42:issue_comment:501', type: 'issue_comment', resource: { number: 3, id: 501 }, url: 'https://github.com/example/project/issues/3#issuecomment-501' } as Partial<TimelineEvent>)
  const reviewComment = opening({ ...base, id: 'repo:42:review_comment:601', type: 'review_comment', resource: { number: 7, id: 601 }, url: 'https://github.com/example/project/pull/7#discussion_r601' } as Partial<TimelineEvent>)
  const review = opening({ ...base, id: 'repo:42:review:701', type: 'review', resource: { number: 7, id: 701, outcome: 'APPROVED' } } as Partial<TimelineEvent>)
  const pushed = opening({ ...base, id: 'repo:42:commit:' + sha, type: 'commit', relationship: 'author', author: renan, resource: { sha } } as Partial<TimelineEvent>)
  const searched = opening({ ...base, id: 'repo:42:commit:' + searchSha, type: 'commit', relationship: 'author', author: renan, resource: { sha: searchSha } } as Partial<TimelineEvent>)
  const release = opening({ ...base, id: 'event:801', type: 'release', resource: { id: 801, tag: 'v1' }, sourceRefs: [{ source: 'rest-events', id: '801' }] } as Partial<TimelineEvent>)
  const events = [comment, reviewComment, review, pushed, searched, release]
  store.update({ events, captures: [
    capture([comment], { id: '9001', type: 'IssueCommentEvent', payload: { issue: { number: 3, user: maintainer, body: 'Issue body by someone else' }, comment: { id: 501, user: renan, body: 'Subject comment' } } }, { source: 'rest-events' }),
    capture([reviewComment], { id: 601, user: renan, body: 'Rename this', path: 'src/app.ts', line: null, original_line: 12 }, { kind: 'detail' }),
    capture([review], { id: 701, user: renan, body: '   ' }, { kind: 'detail' }),
    capture([pushed], { id: '9002', type: 'PushEvent', payload: { commits: [{ sha, message: 'Subject line\n\nBody paragraph' }] } }, { source: 'rest-events' }),
    capture([searched], { sha: searchSha, author: renan, commit: { message: 'Search commit message' } }),
    capture([release], { id: 801, author: maintainer, body: 'Release notes by maintainer' }, { kind: 'detail' }),
  ] })

  store.prepare(target)

  expect(details(target)).toEqual([
    { id: pushed.id, kind: 'commit', text: 'Subject line\n\nBody paragraph', capturedAt: '2026-11-30T13:00:00Z' },
    { id: searched.id, kind: 'commit', text: 'Search commit message', capturedAt: '2026-11-30T13:00:00Z' },
    { id: comment.id, kind: 'issue_comment', text: 'Subject comment', capturedAt: '2026-11-30T13:00:00Z' },
    { id: reviewComment.id, kind: 'review_comment', text: 'Rename this', capturedAt: '2026-11-30T13:00:00Z', path: 'src/app.ts', line: 12 },
  ])
})

it('keeps the earliest captured subject text and its capture date regardless of insertion order', () => {
  for (const order of ['earliest-first', 'latest-first']) {
    const { store, target } = temporaryStore()
    const event = opening()
    const first = capture([event], { number: 7, user: renan, body: 'Original description' }, { capturedAt: '2026-11-30T13:00:00Z', kind: 'detail', identity: '/repos/example/project/pulls/7' })
    const edited = capture([event], { number: 7, user: renan, body: 'Edited description' }, { capturedAt: '2026-12-02T13:00:00Z', day: '2026-12-02', kind: 'detail', identity: '/repos/example/project/pulls/7' })
    store.update({ events: [event] })
    for (const item of order === 'earliest-first' ? [first, edited] : [edited, first]) store.update({ captures: [item] })

    store.prepare(target)

    expect(details(target)).toEqual([{ id: event.id, kind: 'pr', text: 'Original description', capturedAt: '2026-11-30T13:00:00Z' }])
  }
})

it('cuts long text at the code point limit without splitting a character and keeps the full source text', () => {
  const { root, store, target } = temporaryStore()
  const event = opening()
  const body = 'a'.repeat(19999) + '😀' + 'b'.repeat(5000)
  store.update({ events: [event], captures: [capture([event], { number: 7, user: renan, body })] })

  store.prepare(target)

  const [detail] = details(target)
  const text = detail.text as string
  expect(Array.from(text)).toHaveLength(20000)
  expect(text.endsWith('😀')).toBe(true)
  expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(text)).toBe(false)
  expect(detail.truncated).toBe(true)
  const sources = store.read().sources
  expect(sources.some(item => item.record.body === body)).toBe(true)
  expect(readFileSync(join(root, 'timeline-data/source-objects', sources[0].digest + '.json'), 'utf8')).toContain('b'.repeat(5000))
})
