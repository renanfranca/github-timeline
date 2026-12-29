import { expect, it } from 'vitest'

import type { TimelineEvent } from '../../src/timeline/events'
import { reconcile } from '../../src/timeline/reconcile'
import { opening } from '../fixtures/activity'

it('keeps known numeric repositories distinct when a provisional action cannot be assigned uniquely', () => {
  const first = opening()
  const second = opening({
    id: 'repo:43:pr_opened:7',
    repository: { id: 43, name: 'example/project' },
    sourceRefs: [{ source: 'rest-events', id: '901' }],
  })
  const provisional = opening({
    id: 'repo:example/project:pr_opened:7',
    repository: { name: 'Example/Project' },
    sourceRefs: [{ source: 'rest-search', id: 'pr_opened:7' }],
  })
  const result = reconcile([first, second], [provisional], true)
  expect(result.events).toEqual([first, second])
  expect(result.conflicts).toEqual([provisional.id])
  expect(result.conflictSources).toEqual(new Set(['rest-search']))
})

it('does not assign accepted provisional provenance to the first of two equally corroborated numeric repositories', () => {
  const provisional = opening({
    id: 'repo:example/project:pr_opened:7',
    repository: { name: 'example/project' },
  })
  const first = opening({ sourceRefs: [{ source: 'rest-events', id: '900' }] })
  const second = opening({
    id: 'repo:43:pr_opened:7',
    repository: { id: 43, name: 'example/project' },
    sourceRefs: [{ source: 'rest-events', id: '901' }],
  })
  const result = reconcile([provisional], [first, second], true)
  expect(result.conflicts).toContain(provisional.id)
  expect(result.events).toEqual([first, second, provisional])
})

const provisional = (overrides: Partial<TimelineEvent> = {}) =>
  opening({
    id: 'repo:example/project:pr_opened:7',
    repository: { name: 'example/project' },
    ...overrides,
  })

it('reports a named action as a conflict when its instant differs from the known numeric action', () => {
  const previous = opening()
  const incoming = provisional({ timestamp: '2026-11-30T12:10:00Z' })

  const result = reconcile([previous], [incoming])

  expect(result.events).toEqual([previous])
  expect(result.conflicts).toEqual([incoming.id])
})

it('flags every source involved when a named action matches actions in two numeric repositories', () => {
  const named = provisional()
  const twins = [
    opening({ sourceRefs: [{ source: 'rest-events', id: '900' }] }),
    opening({
      id: 'repo:43:pr_opened:7',
      repository: { id: 43, name: 'example/project' },
      sourceRefs: [{ source: 'gharchive', id: '901' }],
    }),
  ]

  const result = reconcile([named], twins)

  expect(result.conflictSources).toEqual(
    new Set(['rest-search', 'rest-events', 'gharchive']),
  )
})

it('reports two named actions with different instants as a conflict', () => {
  const incoming = provisional({ timestamp: '2026-11-30T12:10:00Z' })

  expect(reconcile([provisional()], [incoming]).conflicts).toEqual([incoming.id])
})
