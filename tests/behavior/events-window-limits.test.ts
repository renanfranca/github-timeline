import { expect, it } from 'vitest'

import {
  collected,
  limitation,
  now,
  reasonsByRange,
  twoDays,
} from '../fixtures/events-window'
import { interval, watchEvent } from '../fixtures/sync-harness'

const month = 30 * 86_400_000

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

it('reports separate ranges when a settled day lies between them', async () => {
  const ranges = ['2026-12-17', '2026-12-19'].map((date) => ({ from: date, to: date }))

  const result = await collected([[]], interval('2026-12-17', '2026-12-19'), { ranges })

  expect(result.settled).toEqual(ranges)
  expect(reasonsByRange(result)).toEqual([
    ['2026-12-17', '2026-12-17', [limitation]],
    ['2026-12-19', '2026-12-19', [limitation]],
  ])
})
