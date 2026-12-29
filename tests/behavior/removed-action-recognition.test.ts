import { createHash } from 'node:crypto'

import { expect, it } from 'vitest'

import {
  exclusionHashes,
  KnownEvents,
  removalHashes,
} from '../../scripts/timeline/known-events'
import { opening } from '../fixtures/activity'
import { renan } from '../fixtures/public-activity'

const instant = '2026-11-30T12:09:08Z'

const feedRef = { source: 'rest-events' as const, id: '800' }

// Removals are stored as digests, so these texts are a published format.
const digest = (value: string): string => createHash('sha256').update(value).digest('hex')

const digestOf = (parts: unknown[]): string => digest(JSON.stringify(parts))

const candidate = {
  repository: { id: 42, name: 'example/project' },
  type: 'pr_opened' as const,
  resourceKey: '7',
  ref: { source: 'rest-search' as const, id: 'pr_opened:7' },
  actorId: renan.id,
  authorId: renan.id,
  timestamp: instant,
}

it('remembers that it suppressed a removed action', () => {
  const known = new KnownEvents([], removalHashes(opening()))

  const before = known.suppressed
  const excluded = known.excluded(candidate)
  const other = known.excluded({ ...candidate, resourceKey: '8' })

  expect([before, excluded, other, known.suppressed]).toEqual([false, true, false, true])
})

it('recognizes a removed event without a resource by its own identity', () => {
  const known = new KnownEvents([], [digest('logical:event:800')])

  const excluded = known.excluded({
    repository: candidate.repository,
    type: 'star',
    ref: feedRef,
  })

  expect(excluded).toBe(true)
})

it('recognizes a removed action by its official record alone', () => {
  const known = new KnownEvents([], [digestOf([42, 'pr_opened', 'official', '800'])])

  const excluded = known.excluded({ ...candidate, ref: feedRef })

  expect(excluded).toBe(true)
})

it('recognizes an unnumbered action in any letter case', () => {
  const known = new KnownEvents([], [digest('logical:repo:example/project:pr_opened:7')])

  const excluded = known.excluded({
    ...candidate,
    repository: { name: 'Example/PROJECT' },
  })

  expect(excluded).toBe(true)
})

it('lets a numbered action reach the snapshot despite a provisional removal', () => {
  const bridge = ['example/project', 'pr_opened', '7', instant, renan.id]
  const known = new KnownEvents([], [digestOf(['provisional', ...bridge])])

  const numbered = known.excluded(candidate)
  const named = known.excluded({ ...candidate, repository: { name: 'example/project' } })

  expect([numbered, named]).toEqual([false, true])
})

it('never bridges an action without a participant', () => {
  const bridge = ['provisional', 'example/project', 'pr_opened', '7', instant, null]
  const known = new KnownEvents([], [digestOf(bridge)])

  const excluded = known.excluded({
    ...candidate,
    repository: { name: 'example/project' },
    actorId: undefined,
  })

  expect(excluded).toBe(false)
})

it('never bridges an action without a valid time', () => {
  const hashes = exclusionHashes(opening({ timestamp: 'recently' }))

  expect(hashes).toEqual([
    digest('logical:repo:42:pr_opened:7'),
    digestOf([42, 'pr_opened', 'rest-search', 'pr:7:opened']),
  ])
})
