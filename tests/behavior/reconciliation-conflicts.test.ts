import { expect, it } from 'vitest'
import { reconcile, resourceConflicts } from '../../src/timeline/reconcile'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'

const named = opening({
  id: 'repo:example/project:pr_opened:7',
  repository: { name: 'example/project' },
})
const inOtherRepository = (overrides: Partial<TimelineEvent> = {}) =>
  opening({
    id: 'repo:43:pr_opened:7',
    repository: { id: 43, name: 'example/project' },
    sourceRefs: [{ source: 'rest-events', id: '901' }],
    ...overrides,
  })

it('reports an official id cited by actions of different types as a conflict', () => {
  const opened = opening({ sourceRefs: [{ source: 'gharchive', id: '100' }] })
  const issue = opening({
    id: 'repo:42:issue_opened:7',
    type: 'issue_opened',
    url: 'https://github.com/example/project/issues/7',
    sourceRefs: [{ source: 'rest-events', id: '100' }],
  })

  expect(reconcile([opened], [issue]).conflicts).toEqual([issue.id])
})

it('assigns a named action to the only numeric repository where the same action happened', () => {
  const result = reconcile(
    [opening(), inOtherRepository({ timestamp: '2026-11-30T12:10:00Z' })],
    [named],
  )

  expect(result.conflicts).toEqual([])
  expect(result.events.map((event) => event.id).sort()).toEqual([
    'repo:42:pr_opened:7',
    'repo:43:pr_opened:7',
  ])
})

it('reports a stored named action that fits two numeric repositories once and keeps it', () => {
  const result = reconcile([opening(), inOtherRepository(), named], [])

  expect(result.conflicts).toEqual([named.id])
  expect(result.events).toHaveLength(3)
})

it('keeps a stored action that conflicts with other stored actions', () => {
  const release = (id: string, sourceRefs: TimelineEvent['sourceRefs']) =>
    opening({ type: 'release', id, resource: { id: 22, tag: 'v1' }, sourceRefs })
  const citing = release('event:202', [
    { source: 'gharchive', id: '200' },
    { source: 'gharchive', id: '201' },
  ])

  const result = reconcile(
    [
      release('event:200', [{ source: 'rest-events', id: '200' }]),
      release('event:201', [{ source: 'rest-events', id: '201' }]),
      citing,
    ],
    [],
  )

  expect(result.events.map((event) => event.id)).toEqual([
    'event:200',
    'event:201',
    'event:202',
  ])
  expect(result.conflicts).toEqual([citing.id])
})

it('keeps the Events subject when a stored action also cites an archive ref', () => {
  const feed = opening({
    subject: 'Feed subject',
    sourceRefs: [
      { source: 'gharchive', id: '900' },
      { source: 'rest-events', id: '901' },
    ],
  })
  const archive = opening({
    subject: 'Archive subject',
    sourceRefs: [{ source: 'gharchive', id: '902' }],
  })

  const result = reconcile([feed], [archive])

  expect(result.conflicts).toEqual([])
  expect(result.events[0].subject).toBe('Feed subject')
  expect(result.events[0].sourceRefs).toEqual([
    { source: 'gharchive', id: '900' },
    { source: 'gharchive', id: '902' },
    { source: 'rest-events', id: '901' },
  ])
})

it('merges duplicate stored provisional actions under ambiguity and sorts same-source refs by id', () => {
  const firstNamed = opening({
    id: 'repo:example/project:pr_opened:7',
    repository: { name: 'example/project' },
    sourceRefs: [{ source: 'rest-search', id: 'pr:7:b' }],
  })
  const secondNamed = opening({
    id: 'repo:example/project:pr_opened:7',
    repository: { name: 'example/project' },
    sourceRefs: [{ source: 'rest-search', id: 'pr:7:a' }],
  })

  const result = reconcile([opening(), inOtherRepository(), firstNamed, secondNamed], [])
  const keptNamed = result.events.find((event) => event.id === firstNamed.id)

  expect(result.conflicts).toEqual([firstNamed.id, secondNamed.id])
  expect(result.events).toHaveLength(3)
  expect(keptNamed?.sourceRefs).toEqual([
    { source: 'rest-search', id: 'pr:7:a' },
    { source: 'rest-search', id: 'pr:7:b' },
  ])
})

it('merges numeric non-keyed actions sharing a logical id without official numeric ids', () => {
  const first = opening({
    type: 'release',
    id: 'release:22',
    resource: { id: 22, tag: 'v1' },
    sourceRefs: [{ source: 'rest-search', id: 'release:22:b' }],
  })
  const second = opening({
    type: 'release',
    id: 'release:22',
    resource: { id: 22, tag: 'v1' },
    sourceRefs: [{ source: 'rest-search', id: 'release:22:a' }],
  })

  const result = reconcile([first], [second])

  expect(result.conflicts).toEqual([])
  expect(result.events).toHaveLength(1)
  expect(result.events[0].sourceRefs).toEqual([
    { source: 'rest-search', id: 'release:22:a' },
    { source: 'rest-search', id: 'release:22:b' },
  ])
})

it('reports a conflict when provisional and numeric non-keyed actions share a logical id without official ids', () => {
  const provisionalRelease = opening({
    type: 'release',
    id: 'release:22',
    repository: { name: 'example/project' },
    resource: { id: 22, tag: 'v1' },
    sourceRefs: [{ source: 'rest-search', id: 'release:22:provisional' }],
  })
  const numericRelease = opening({
    type: 'release',
    id: 'release:22',
    repository: { id: 42, name: 'example/project' },
    resource: { id: 22, tag: 'v1' },
    sourceRefs: [{ source: 'rest-search', id: 'release:22:numeric' }],
  })

  const provisionalFirst = reconcile([provisionalRelease], [numericRelease])
  const numericFirst = reconcile([numericRelease], [provisionalRelease])

  expect(provisionalFirst.conflicts).toEqual(['release:22'])
  expect(provisionalFirst.events).toEqual([provisionalRelease])
  expect(numericFirst.conflicts).toEqual(['release:22'])
  expect(numericFirst.events).toEqual([numericRelease])
})

it('detects resource conflicts across every tracked identity attribute', () => {
  const conflictsFor = (
    event: TimelineEvent,
    resource: Record<string, unknown>,
  ): boolean => resourceConflicts(event, { type: event.type, resource })

  expect([
    conflictsFor(opening(), { number: 8 }),
    conflictsFor(opening({ type: 'release', resource: { id: 10, tag: 'v1' } }), {
      id: 11,
    }),
    conflictsFor(opening({ type: 'commit', resource: { sha: 'a'.repeat(40) } }), {
      sha: 'b'.repeat(40),
    }),
    conflictsFor(opening({ type: 'push', resource: { ref: 'refs/heads/main' } }), {
      ref: 'refs/heads/dev',
    }),
    conflictsFor(
      opening({ type: 'ref_created', resource: { kind: 'branch', ref: 'main' } }),
      { kind: 'tag' },
    ),
    conflictsFor(
      opening({
        type: 'push',
        resource: { ref: 'refs/heads/main', before: 'a'.repeat(40) },
      }),
      { before: 'c'.repeat(40) },
    ),
    conflictsFor(
      opening({
        type: 'push',
        resource: { ref: 'refs/heads/main', head: 'b'.repeat(40) },
      }),
      { head: 'd'.repeat(40) },
    ),
    conflictsFor(opening({ type: 'release', resource: { id: 10, tag: 'v1' } }), {
      id: 10,
    }),
  ]).toEqual([true, true, true, true, true, true, true, false])
})
