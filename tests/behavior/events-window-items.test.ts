import { expect, it } from 'vitest'

import { collected, limitation, reasonsByRange, twoDays } from '../fixtures/events-window'
import { renan } from '../fixtures/public-activity'
import { commitHit, pushEvent, watchEvent } from '../fixtures/sync-harness'

it.each([['a text'], [{ id: '1' }]])(
  'leaves the whole period pending because of the unreadable item %o',
  async (item) => {
    const result = await collected(
      [[item, watchEvent('2', '2026-12-19T12:00:00Z')]],
      twoDays,
    )

    expect(result.events.map((event) => event.id)).toEqual(['event:2'])
    expect(result.captures.map((capture) => capture.identity)).toEqual(['2'])
    expect([result.failed, result.settled]).toEqual([true, []])
    expect(reasonsByRange(result)).toEqual([
      ['2026-12-18', '2026-12-19', [limitation, 'unverified-resource']],
    ])
  },
)

it('stores an item that could not be resolved without any event', async () => {
  const unnamed = watchEvent('1', '2026-12-19T12:00:00Z', { repo: {} })

  const { captures, failed } = await collected([[unnamed]])

  expect(failed).toBe(true)
  expect(captures).toEqual([
    expect.objectContaining({ identity: '1', events: [], retryable: true }),
  ])
})

it('leaves only its day pending because of an item without a readable actor', async () => {
  const unowned = watchEvent('1', '2026-12-19T12:00:00Z', { actor: {} })

  const result = await collected([[unowned]], twoDays)

  expect(result.captures).toEqual([])
  expect(result.settled).toEqual([{ from: '2026-12-18', to: '2026-12-18' }])
  expect(reasonsByRange(result)).toEqual([
    ['2026-12-18', '2026-12-18', [limitation]],
    ['2026-12-19', '2026-12-19', [limitation, 'unverified-resource']],
  ])
})

it.each([
  [900, '900'],
  [undefined, 'unresolved'],
])('stores an item with the identity %s as %s', async (id, identity) => {
  const item = { ...watchEvent('1', '2026-12-19T12:00:00Z'), id }

  const { captures } = await collected([[item]])

  expect(captures.map((capture) => capture.identity)).toEqual([identity])
})

it('settles a day whose only limitation is an optional detail', async () => {
  const release = watchEvent('1', '2026-12-19T12:00:00Z', {
    type: 'ReleaseEvent',
    payload: { release: { id: 25 } },
  })

  const result = await collected([[release]])

  expect(result.failed).toBe(false)
  expect(reasonsByRange(result)).toEqual([
    ['2026-12-19', '2026-12-19', [limitation, 'optional-detail-unavailable']],
  ])
  expect(result.captures[0].retryable).toBeUndefined()
})

it('separates neighbouring days that have different limitations', async () => {
  const unknown = watchEvent('1', '2026-12-18T12:00:00Z', { type: 'Unknown' })
  const release = watchEvent('2', '2026-12-19T12:00:00Z', {
    type: 'ReleaseEvent',
    payload: { release: { id: 25 } },
  })

  const result = await collected([[release, unknown]], twoDays)

  expect(reasonsByRange(result)).toEqual([
    ['2026-12-18', '2026-12-18', [limitation, 'unsupported-event']],
    ['2026-12-19', '2026-12-19', [limitation, 'optional-detail-unavailable']],
  ])
})

it('keeps the first text of a commit pushed twice', async () => {
  const sha = 'ab'.repeat(20)
  const pushed = (id: string, message: string): unknown => {
    const commit = { author: { date: '2026-12-19T10:00:00Z' }, message }
    const commits = [commitHit(sha, '', { author: renan, commit })]
    const unknownRange = { before: undefined, head: undefined }
    return pushEvent(id, '2026-12-19T12:00:00Z', { ...unknownRange, commits })
  }

  const { events } = await collected([[pushed('1', 'First'), pushed('2', 'Second')]])

  const commits = events.filter((event) => event.type === 'commit')
  expect(commits.map((event) => event.subject)).toEqual(['First', 'First'])
})
