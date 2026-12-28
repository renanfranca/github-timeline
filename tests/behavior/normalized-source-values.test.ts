import { expect, it } from 'vitest'

import {
  normalizeEvent,
  safeSubject,
  sourceTimestamp,
} from '../../scripts/timeline/normalize'
import { maintainer } from '../fixtures/public-activity'
import { routedClient } from '../fixtures/routed-client'
import { watchEvent } from '../fixtures/sync-harness'

const largestText = 1_000_000

it.each([
  ['2026-11-01 03:00:00 UTC', '2026-11-01T03:00:00Z'],
  ['2026-11-01 03:00:00.123 UTC', '2026-11-01T03:00:00.123Z'],
  ['2026-11-01T03:00:00.120Z', '2026-11-01T03:00:00.120Z'],
  ['2026-11-01T00:00:00-03:00', '2026-11-01T03:00:00Z'],
])('reads the source time %s as %s', (value, expected) => {
  expect(sourceTimestamp(value)).toBe(expected)
})

it.each([
  'x2026-11-01 03:00:00 UTC',
  '2026-11-01 03:00:00 UTC+1',
  '2026-11-01 03:00:00 UTC[UTC]',
  '2026-11-01 03:00:00',
])('refuses the ambiguous source time %s', (value) => {
  expect(() => sourceTimestamp(value)).toThrow()
})

it('keeps up to 1,000 characters of the largest accepted text', () => {
  const text = 'x'.repeat(largestText)

  expect(safeSubject(text)).toBe('x'.repeat(1000))
  expect(safeSubject(text, 'Fallback')).toBe('x'.repeat(1000))
})

it.each([
  ['missing', undefined],
  ['blank', '   '],
  ['oversized', 'x'.repeat(largestText + 1)],
])('replaces a %s subject only when a fallback exists', (_, value) => {
  expect(safeSubject(value, 'Fallback')).toBe('Fallback')
  expect(() => safeSubject(value)).toThrow('Public resource unavailable or ineligible')
})

it.each(['600x', 'x600', '6.5'])('refuses the event identity %s', async (id) => {
  const { client } = routedClient()

  await expect(
    normalizeEvent(client, watchEvent(id, '2026-12-20T12:00:00Z'), 'rest-events'),
  ).rejects.toThrow('Public resource unavailable or ineligible')
})

it('refuses a numeric event identity that lost precision', async () => {
  const { client } = routedClient()
  const raw = watchEvent('', '2026-12-20T12:00:00Z', { id: 2 ** 53 })

  await expect(normalizeEvent(client, raw, 'rest-events')).rejects.toThrow()
})

it('accepts a numeric event identity', async () => {
  const { client } = routedClient()
  const raw = watchEvent('', '2026-12-20T12:00:00Z', { id: 600 })

  const result = await normalizeEvent(client, raw, 'rest-events')

  expect(result.events.map((event) => event.id)).toEqual(['event:600'])
})

it('refuses an event performed by someone else', async () => {
  const { client } = routedClient()
  const raw = watchEvent('600', '2026-12-20T12:00:00Z', { actor: maintainer })

  await expect(normalizeEvent(client, raw, 'rest-events')).rejects.toThrow(
    'Public resource unavailable or ineligible',
  )
})
