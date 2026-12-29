import { expect, it } from 'vitest'

import type { TimelineEvent } from '../../src/timeline/events'
import { reconcile } from '../../src/timeline/reconcile'
import { resourceConflicts } from '../../src/timeline/reconcile-matches'
import { opening } from '../fixtures/activity'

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
