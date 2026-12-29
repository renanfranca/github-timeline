import { expect, it } from 'vitest'
import {
  actionIdentity,
  sameAction,
  sameNamedResource,
  sameOfficial,
  withRepositoryId,
  type ActionIdentity,
  type TimelineEvent,
} from '../../src/timeline/events'
import { opening } from '../fixtures/activity'

const idless = (overrides: Partial<TimelineEvent> = {}) =>
  actionIdentity(
    opening({
      id: 'repo:example/project:pr_opened:7',
      repository: { name: 'example/project' },
      ...overrides,
    }),
  )
const numeric = (overrides: Partial<TimelineEvent> = {}) =>
  actionIdentity(opening(overrides))
const withParticipants = (
  identity: ActionIdentity,
  actorId?: number,
  authorId?: number,
): ActionIdentity => ({ ...identity, actorId, authorId })

it('never treats actions on different resources as the same, even when they share an official id', () => {
  const first = numeric({ sourceRefs: [{ source: 'gharchive', id: '100' }] })
  const second = numeric({
    resource: { number: 8 },
    url: 'https://github.com/example/project/pull/8',
    sourceRefs: [{ source: 'rest-events', id: '100' }],
  })

  expect(sameAction(first, second)).toBe(false)
  expect(sameAction(first, first)).toBe(true)
})

it('never treats actions of different types or repositories as the same official action', () => {
  const sourceRefs = [{ source: 'gharchive' as const, id: '100' }]
  const opened = numeric({ sourceRefs })

  expect(sameAction(opened, { ...opened, type: 'issue_opened' })).toBe(false)
  expect(
    sameAction(opened, { ...opened, repository: { ...opened.repository, id: 43 } }),
  ).toBe(false)
})

it('does not name an author for a merge that tells none', () => {
  expect(numeric({ type: 'pr_merged' }).authorId).toBeUndefined()
  expect(numeric().authorId).toBe(6011616)
})

it('keeps the repository number of an action when no other number is known', () => {
  expect(withRepositoryId(opening(), undefined)).toEqual(opening())
})

it('joins a named resource with a numeric one only when both name the same kind of participant', () => {
  const anonymous = [withParticipants(numeric()), withParticipants(idless())]
  const crossed = [
    withParticipants(numeric(), undefined, 6011616),
    withParticipants(idless(), 6011616),
  ]

  expect(sameAction(anonymous[0], anonymous[1])).toBe(false)
  expect(sameAction(crossed[0], crossed[1])).toBe(false)
  expect(sameAction(numeric(), idless())).toBe(true)
})

it('keeps a named resource apart from a numeric one when their participants disagree', () => {
  const otherActor = withParticipants(idless(), 99, 6011616)
  const otherAuthor = withParticipants(idless(), 6011616, 99)

  expect(sameAction(numeric(), otherActor)).toBe(false)
  expect(sameAction(numeric(), otherAuthor)).toBe(false)
})

it('recognizes the same official action only from numeric ids outside Search', () => {
  const cited = (source: TimelineEvent['sourceRefs'][number]['source'], id = '7') =>
    numeric({ sourceRefs: [{ source, id }] })

  expect(sameOfficial(cited('gharchive'), cited('gharchive'))).toBe(true)
  expect(sameOfficial(cited('gharchive'), cited('rest-search'))).toBe(false)
  expect(sameOfficial(cited('gharchive', 'x7'), cited('gharchive', 'x7'))).toBe(false)
})

it('keeps named resources apart when their repository names differ', () => {
  const renamed = idless({
    id: 'repo:example/other:pr_opened:7',
    repository: { name: 'example/other' },
    url: 'https://github.com/example/other/pull/7',
  })

  expect(sameAction(numeric(), renamed)).toBe(false)
})

it('lets a participant missing on one side agree with the other', () => {
  expect(
    sameAction(
      withParticipants(numeric(), undefined, 6011616),
      withParticipants(idless(), 6011616, 6011616),
    ),
  ).toBe(true)
  expect(
    sameAction(
      withParticipants(numeric(), 6011616),
      withParticipants(idless(), 6011616, 6011616),
    ),
  ).toBe(true)
})

it('joins named and numeric actions on actors alone, but not on an actor and an author', () => {
  expect(
    sameAction(withParticipants(numeric(), 6011616), withParticipants(idless(), 6011616)),
  ).toBe(true)
  expect(
    sameAction(
      withParticipants(numeric(), 6011616),
      withParticipants(idless(), undefined, 6011616),
    ),
  ).toBe(false)
})

it('matches named resources only when type, resourceKey, and case-insensitive repo agree', () => {
  const base = numeric()

  expect(sameNamedResource(base, { ...base, type: 'pr_merged' })).toBe(false)
  expect(
    sameNamedResource(
      { ...base, resourceKey: undefined },
      { ...base, resourceKey: undefined },
    ),
  ).toBe(false)
  expect(sameNamedResource(base, { ...base, resourceKey: '8' })).toBe(false)
  expect(
    sameNamedResource(base, {
      ...idless(),
      repository: { name: 'EXAMPLE/PROJECT' },
    }),
  ).toBe(true)
})

it('requires valid timestamps on both sides when matching a named resource to a numeric one', () => {
  expect(sameAction({ ...numeric(), timestamp: undefined }, idless())).toBe(false)
  expect(sameAction(numeric(), { ...idless(), timestamp: undefined })).toBe(false)
  expect(sameAction({ ...numeric(), timestamp: 'not-a-date' }, idless())).toBe(false)
  expect(sameAction(numeric(), { ...idless(), timestamp: 'not-a-date' })).toBe(false)
})

it('does not treat a missing resource key as a conflicting resource', () => {
  const first = numeric({ sourceRefs: [{ source: 'gharchive', id: '100' }] })
  const matchingOfficial = {
    ...numeric({ sourceRefs: [{ source: 'rest-events', id: '100' }] }),
    resourceKey: undefined,
  }
  const differentOfficial = {
    ...numeric({ sourceRefs: [{ source: 'rest-events', id: '200' }] }),
    resourceKey: undefined,
  }

  expect(sameAction(first, matchingOfficial)).toBe(true)
  expect(sameAction(first, differentOfficial)).toBe(false)
})
