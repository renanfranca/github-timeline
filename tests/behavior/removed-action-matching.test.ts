import { createHash } from 'node:crypto'

import { expect, it } from 'vitest'

import {
  exclusionHashes,
  KnownEvents,
  removalHashes,
} from '../../scripts/timeline/known-events'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { renan } from '../fixtures/public-activity'

const instant = '2026-11-30T12:09:08Z'
const sha = 'ab'.repeat(20)
const feedRef = { source: 'rest-events' as const, id: '800' }

// Removals are stored as digests, so these texts are a published format.
const digest = (value: string): string => createHash('sha256').update(value).digest('hex')
const digestOf = (parts: unknown[]): string => digest(JSON.stringify(parts))

const unnumbered = (overrides: Partial<TimelineEvent> = {}): TimelineEvent =>
  opening({
    id: 'repo:example/project:pr_opened:7',
    repository: { name: 'Example/Project' },
    sourceRefs: [feedRef],
    ...overrides,
  })
const star = opening({
  id: 'event:800',
  type: 'star',
  resource: {},
  sourceRefs: [feedRef],
})
const candidate = {
  repository: { id: 42, name: 'example/project' },
  type: 'pr_opened' as const,
  resourceKey: '7',
  ref: { source: 'rest-search' as const, id: 'pr_opened:7' },
  actorId: renan.id,
  authorId: renan.id,
  timestamp: instant,
}

it('stores a removed action of a numbered repository under these digests', () => {
  const hashes = removalHashes(opening())

  expect(hashes).toEqual([
    digest('removed:repo:42:pr_opened:7'),
    digest('logical:repo:42:pr_opened:7'),
    digestOf([42, 'pr_opened', 'rest-search', 'pr:7:opened']),
    digestOf(['missing', 'example/project', 'pr_opened', '7', instant, renan.id]),
  ])
})

it('stores a removed action of an unnumbered repository under these digests', () => {
  const hashes = removalHashes(unnumbered())

  expect(hashes).toEqual([
    digest('removed:repo:example/project:pr_opened:7'),
    digest('logical:repo:example/project:pr_opened:7'),
    digestOf(['example/project', 'pr_opened', 'official', '800']),
    digestOf(['provisional', 'official', 'pr_opened', '800', '7']),
    digestOf(['provisional', 'example/project', 'pr_opened', '7', instant, renan.id]),
  ])
})

it('recognizes an unnumbered action by both kinds of bridge', () => {
  const hashes = exclusionHashes(unnumbered())

  expect(hashes).toEqual([
    digest('logical:repo:example/project:pr_opened:7'),
    digestOf(['example/project', 'pr_opened', 'official', '800']),
    digestOf(['provisional', 'official', 'pr_opened', '800', '7']),
    digestOf(['provisional', 'example/project', 'pr_opened', '7', instant, renan.id]),
    digestOf(['missing', 'official', 'pr_opened', '800', '7']),
    digestOf(['missing', 'example/project', 'pr_opened', '7', instant, renan.id]),
  ])
})

it('recognizes a numbered action only by its provisional bridge', () => {
  const hashes = exclusionHashes(opening())

  expect(hashes).toEqual([
    digest('logical:repo:42:pr_opened:7'),
    digestOf([42, 'pr_opened', 'rest-search', 'pr:7:opened']),
    digestOf(['provisional', 'example/project', 'pr_opened', '7', instant, renan.id]),
  ])
})

it('bridges an action without a resource only by its official record', () => {
  const hashes = exclusionHashes(star)

  expect(hashes).toEqual([
    digest('logical:event:800'),
    digestOf([42, 'star', 'official', '800']),
    digestOf(['provisional', 'official', 'star', '800', null]),
  ])
})

it('bridges a commit by its author instead of its committer', () => {
  const commit = opening({
    id: 'repo:42:commit:' + sha,
    type: 'commit',
    actor: { id: 99, login: 'maintainer' },
    author: renan,
    resource: { sha },
  })

  const hashes = exclusionHashes(commit)

  expect(hashes.at(-1)).toBe(
    digestOf(['provisional', 'example/project', 'commit', sha, instant, renan.id]),
  )
})

it('bridges a merge by who merged it instead of its author', () => {
  const merge = opening({
    id: 'repo:42:pr_merged:7',
    type: 'pr_merged',
    actor: { id: 99, login: 'maintainer' },
    author: renan,
  })

  const hashes = exclusionHashes(merge)

  expect(hashes.at(-1)).toBe(
    digestOf(['provisional', 'example/project', 'pr_merged', '7', instant, 99]),
  )
})

it.each([
  ['rest-search' as const, '800'],
  ['rest-events' as const, 'x800'],
  ['rest-events' as const, '800x'],
])('does not take a %s record named %s for an official one', (source, id) => {
  const hashes = exclusionHashes(opening({ sourceRefs: [{ source, id }] }))

  expect(hashes).toEqual([
    digest('logical:repo:42:pr_opened:7'),
    digestOf([42, 'pr_opened', source, id]),
    digestOf(['provisional', 'example/project', 'pr_opened', '7', instant, renan.id]),
  ])
})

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
