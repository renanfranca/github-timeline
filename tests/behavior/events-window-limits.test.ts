import { expect, it } from 'vitest'

import type { Acquisition } from '../../scripts/timeline/acquisition'
import { acquireEventsWindow } from '../../scripts/timeline/acquire-events'
import { renan } from '../fixtures/public-activity'
import {
  commitHit,
  day,
  interval,
  pagedJson,
  pushEvent,
  syncRouteClient,
  watchEvent,
  type RecordedCall,
} from '../fixtures/sync-harness'

type Options = Parameters<typeof acquireEventsWindow>[2]
type Collected = Acquisition & { calls: RecordedCall[] }

const now = Date.parse('2026-12-20T12:00:00Z')
const month = 30 * 86_400_000
const feed = '/users/renanfranca/events/public'
const limitation = 'events-retention-limit'
const twoDays = interval('2026-12-18', '2026-12-19')

async function collected(
  pages: unknown[][],
  period = day('2026-12-19'),
  options: Options = {},
): Promise<Collected> {
  const { client, calls } = syncRouteClient((url, call) => {
    if (url.pathname !== feed) return undefined
    const page = Number(call.page)
    const next = `https://api.github.com${feed}?per_page=100&page=${page + 1}`
    return pagedJson(pages[page - 1], page < pages.length ? next : undefined)
  })
  const result = await acquireEventsWindow(client, period, { now, ...options })
  return { ...result, calls: calls.filter((call) => call.path === feed) }
}

const reasonsByRange = ({ coverage }: Acquisition): unknown[] =>
  coverage.map(({ from, to, reasons }) => [from, to, reasons])

it('misses nothing when the period starts exactly at the retention limit', async () => {
  const start = Date.parse('2026-12-19T03:00:00Z')

  const result = await collected([[]], twoDays, { now: start - 86_400_000 + month })

  expect(reasonsByRange(result)).toEqual([['2026-12-18', '2026-12-19', [limitation]]])
})

it('asks for nothing when the period ends exactly at the retention limit', async () => {
  const end = Date.parse('2026-12-20T03:00:00Z')

  const result = await collected([[]], twoDays, { now: end + month })

  expect(result.calls).toEqual([])
  expect(reasonsByRange(result)).toEqual([
    ['2026-12-18', '2026-12-19', ['events-missed-window', limitation]],
  ])
})

it.each([
  [0, 1, false, [limitation]],
  [1, 0, true, ['events-poll-deferred', limitation]],
])(
  'with %i ms left to wait makes %i requests',
  async (wait, requests, failed, reasons) => {
    const result = await collected([[]], undefined, {
      previous: { nextPollAt: now + wait },
    })

    expect(result.calls).toHaveLength(requests)
    expect(result.failed).toBe(failed)
    expect(reasonsByRange(result)).toEqual([['2026-12-19', '2026-12-19', reasons]])
  },
)

it('reads at most three pages and says what the feed could not reach', async () => {
  const pages = ['1', '2', '3', '4'].map((id) => [watchEvent(id, '2026-12-19T12:00:00Z')])

  const result = await collected(pages, twoDays)

  expect(result.calls.map((call) => call.page)).toEqual(['1', '2', '3'])
  expect(result.failed).toBe(false)
  expect(reasonsByRange(result)).toEqual([
    ['2026-12-18', '2026-12-19', ['events-capacity-limit', limitation]],
  ])
})

it('stops at an older day even when the feed is out of order', async () => {
  const older = watchEvent('1', '2026-12-17T12:00:00Z')
  const newer = watchEvent('2', '2026-12-19T12:00:00Z')

  const result = await collected([[older, newer], []], twoDays)

  expect(result.calls).toHaveLength(1)
  expect(result.events.map((event) => event.id)).toEqual(['event:2'])
  expect(result.failed).toBe(false)
})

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

it('reports separate ranges when a settled day lies between them', async () => {
  const ranges = ['2026-12-17', '2026-12-19'].map((date) => ({ from: date, to: date }))

  const result = await collected([[]], interval('2026-12-17', '2026-12-19'), { ranges })

  expect(result.settled).toEqual(ranges)
  expect(reasonsByRange(result)).toEqual([
    ['2026-12-17', '2026-12-17', [limitation]],
    ['2026-12-19', '2026-12-19', [limitation]],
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
