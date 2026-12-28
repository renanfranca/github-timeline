import { expect, it } from 'vitest'

import { KnownEvents } from '../../scripts/timeline/known-events'
import { opening } from '../fixtures/activity'
import { renan } from '../fixtures/public-activity'

const instant = '2026-11-30T12:09:08Z'
const later = '2026-11-30T15:00:00Z'
const searchRef = { source: 'rest-search' as const, id: 'pr_opened:7' }
const feedRef = { source: 'rest-events' as const, id: '800' }
const numberedRepository = { id: 42, name: 'example/project' }
const namedRepository = { name: 'example/project' }

const candidate = {
  repository: numberedRepository,
  type: 'pr_opened' as const,
  resourceKey: '7',
  ref: searchRef,
  actorId: renan.id,
  authorId: renan.id,
  timestamp: instant,
}
const numbered = opening({ sourceRefs: [feedRef] })
const provisional = opening({
  id: 'repo:example/project:pr_opened:7',
  repository: namedRepository,
  sourceRefs: [searchRef],
})

it('knows nothing until it receives an event', () => {
  const known = new KnownEvents()

  expect(known.find(candidate)).toBeUndefined()
  expect(known.excluded(candidate)).toBe(false)
})

it('lists each source of a reused action once and in order', () => {
  const archiveRef = { source: 'gharchive' as const, id: '800' }
  const known = new KnownEvents([
    opening({ sourceRefs: [searchRef, feedRef, archiveRef] }),
  ])

  const found = known.find(candidate)

  expect(found?.sourceRefs).toEqual([archiveRef, feedRef, searchRef])
})

it('finds an action received after the snapshot was read', () => {
  const known = new KnownEvents()

  known.add([numbered])

  expect(known.find(candidate)).toMatchObject({
    id: 'repo:42:pr_opened:7',
    subject: 'Add timeline',
    sourceRefs: [feedRef, searchRef],
  })
})

it('joins a provisional action with its numbered record and keeps its text', () => {
  const known = new KnownEvents([provisional])

  known.add([opening({ sourceRefs: [feedRef], subject: 'Renamed later' })])

  expect(known.find(candidate)).toMatchObject({
    id: 'repo:42:pr_opened:7',
    subject: 'Add timeline',
    sourceRefs: [feedRef, searchRef],
  })
})

it('joins records of the same official event under different identities', () => {
  const known = new KnownEvents([{ ...provisional, sourceRefs: [feedRef] }])

  known.add([opening({ sourceRefs: [feedRef], timestamp: later })])

  const found = known.find({ ...candidate, repository: namedRepository })
  expect(found).toMatchObject({
    id: 'repo:example/project:pr_opened:7',
    timestamp: instant,
  })
  expect(known.find(candidate)).toMatchObject({ timestamp: instant })
})

it('keeps the first of two provisional actions that share an identity', () => {
  const known = new KnownEvents([provisional])

  known.add([{ ...provisional, timestamp: later, subject: 'Another repository' }])

  expect(known.find(candidate)).toMatchObject({ timestamp: instant })
  expect(known.find({ ...candidate, timestamp: later })).toBeUndefined()
})

it('accepts a numbered action beside a provisional one from another moment', () => {
  const known = new KnownEvents([provisional])

  known.add([opening({ timestamp: later, sourceRefs: [feedRef], subject: 'Later' })])

  const provisionalCandidate = { ...candidate, repository: namedRepository }
  expect(known.find({ ...candidate, timestamp: later })?.subject).toBe('Later')
  expect(known.find(provisionalCandidate)?.subject).toBe('Add timeline')
})

it('leaves known actions untouched by a contradictory record', () => {
  const known = new KnownEvents([numbered, { ...provisional, sourceRefs: [feedRef] }])

  known.add([
    opening({
      id: 'repo:42:pr_opened:9',
      resource: { number: 9 },
      sourceRefs: [feedRef],
    }),
  ])

  expect(known.find(candidate)).toBeUndefined()
})

it('refuses to reuse an action when its official record belongs to another', () => {
  const other = opening({
    id: 'repo:42:pr_opened:9',
    resource: { number: 9 },
    sourceRefs: [feedRef],
  })
  const known = new KnownEvents([opening(), other])

  expect(known.find({ ...candidate, ref: feedRef })).toBeUndefined()
  expect(known.find(candidate)?.id).toBe('repo:42:pr_opened:7')
})
