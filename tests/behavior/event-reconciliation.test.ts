import { expect, it } from 'vitest'

import type { TimelineEvent } from '../../src/timeline/events'
import { reconcile } from '../../src/timeline/reconcile'
import { opening } from '../fixtures/activity'

it('retains opening and acceptance separately while joining source evidence across repository renames', () => {
  const original = opening()
  const archived = opening({
    id: 'other-id',
    repository: { id: 42, name: 'example/new-name' },
    url: 'https://github.com/example/new-name/pull/7',
    sourceRefs: [{ source: 'gharchive', id: '900' }],
  })
  const merged = opening({
    id: 'repo:42:pr_merged:7',
    type: 'pr_merged',
    timestamp: '2026-11-30T12:28:52Z',
    actor: { id: 9, login: 'maintainer' },
    author: { id: 6011616, login: 'renanfranca' },
    relationship: 'accepted_pr',
    sourceRefs: [{ source: 'rest-search', id: 'pr:7:merged' }],
  })

  const result = reconcile([original], [archived, merged])
  expect(result.conflicts).toEqual([])
  expect(result.events.map((event) => event.type)).toEqual(['pr_merged', 'pr_opened'])
  expect(result.events[1].sourceRefs).toEqual([
    { source: 'gharchive', id: '900' },
    { source: 'rest-search', id: 'pr:7:opened' },
  ])
  expect(reconcile(result.events, [archived, merged]).events).toEqual(result.events)
})

it('does not collapse repeated release actions or conflicting official IDs for different PR numbers', () => {
  const first = opening({ sourceRefs: [{ source: 'gharchive', id: '100' }] })
  const conflict = opening({
    resource: { number: 8 },
    sourceRefs: [{ source: 'rest-events', id: '100' }],
    url: 'https://github.com/example/project/pull/8',
  })
  const release = opening({
    type: 'release',
    id: 'event:200',
    resource: { id: 22, tag: 'v1' },
    sourceRefs: [{ source: 'rest-events', id: '200' }],
  })
  const repeat = opening({
    type: 'release',
    id: 'event:201',
    resource: { id: 22, tag: 'v1' },
    sourceRefs: [{ source: 'rest-events', id: '201' }],
  })
  const result = reconcile([first, release], [conflict, repeat])
  expect(result.conflicts).toHaveLength(1)
  expect(
    result.events
      .filter((event) => event.type === 'pr_opened')
      .map((event) => event.resource),
  ).toEqual([{ number: 7 }])
  expect(
    result.events.filter((event) => event.type === 'release').map((event) => event.id),
  ).toEqual(['event:200', 'event:201'])
})

it('proves stable commit identity across repository representations without changing accepted facts', () => {
  const sha = 'a'.repeat(40)
  const provisional = opening({
    id: 'repo:example/project:commit:' + sha,
    repository: { name: 'example/project' },
    type: 'commit',
    resource: { sha },
    sourceRefs: [{ source: 'rest-search', id: 'commit:' + sha }],
  })
  const archive = opening({
    ...provisional,
    id: 'repo:42:commit:' + sha,
    repository: { id: 42, name: 'Example/Project' },
    subject: 'Changed subject',
    sourceRefs: [{ source: 'gharchive', id: 'commit:' + sha }],
  })
  const result = reconcile([provisional], [archive], true)
  expect(result.conflicts).toEqual([])
  expect(result.events).toEqual([
    {
      ...provisional,
      id: archive.id,
      repository: { id: 42, name: 'example/project' },
      sourceRefs: [
        { source: 'gharchive', id: 'commit:' + sha },
        ...provisional.sourceRefs,
      ],
    },
  ])
})

const provisional = (overrides: Partial<TimelineEvent> = {}) =>
  opening({
    id: 'repo:example/project:pr_opened:7',
    repository: { name: 'example/project' },
    ...overrides,
  })

it('keeps joining evidence after an action receives the number of its repository', () => {
  const feed = opening({ sourceRefs: [{ source: 'rest-events', id: '900' }] })
  const archive = opening({ sourceRefs: [{ source: 'gharchive', id: '901' }] })

  const result = reconcile([provisional()], [feed, archive])

  expect(result.conflicts).toEqual([])
  expect(result.events.map((event) => event.id)).toEqual(['repo:42:pr_opened:7'])
  expect(result.events[0].sourceRefs.map((ref) => ref.source)).toEqual([
    'gharchive',
    'rest-events',
    'rest-search',
  ])
})

it('compares action instants by time rather than by their written form', () => {
  const result = reconcile(
    [opening()],
    [provisional({ timestamp: '2026-11-30T12:09:08.000Z' })],
  )

  expect(result.conflicts).toEqual([])
  expect(result.events).toHaveLength(1)
})

it('reports an action that cites the official ids of two known actions as a conflict', () => {
  const release = (id: string, sourceRefs: TimelineEvent['sourceRefs']) =>
    opening({ type: 'release', id, resource: { id: 22, tag: 'v1' }, sourceRefs })
  const known = [
    release('event:200', [{ source: 'rest-events', id: '200' }]),
    release('event:201', [{ source: 'rest-events', id: '201' }]),
  ]
  const incoming = release('event:202', [
    { source: 'gharchive', id: '200' },
    { source: 'gharchive', id: '201' },
  ])

  const result = reconcile(known, [incoming])

  expect(result.events.map((event) => event.id)).toEqual(['event:200', 'event:201'])
  expect(result.conflicts).toEqual([incoming.id])
})
