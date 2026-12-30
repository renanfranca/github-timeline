import { expect, it } from 'vitest'

import {
  coverageSchema,
  digestSchema,
  emptyManifest,
  monthEntrySchema,
  monthlySchema,
  serialize,
  storageManifestBase,
} from '../../src/timeline/dataset'
import { opening } from '../fixtures/activity'
import { monthEntry } from '../fixtures/public-files'

const partitionIssue = 'Invalid month partition, ordering, or duplicate ID'

function issuesOf(schema: typeof monthlySchema, value: unknown): string[] | undefined {
  return schema.safeParse(value).error?.issues.map((issue) => issue.message)
}

const november = (...timestamps: string[]) => ({
  version: 1,
  month: '2026-11',
  events: timestamps.map((timestamp, index) =>
    opening({ id: `event:${index}`, timestamp }),
  ),
})

it('starts a store without months or gaps', () => {
  expect(emptyManifest).toEqual({ version: 1, lastUpdated: null, months: [], gaps: [] })
})

it('ends each stored file with a line break', () => {
  expect(serialize({ version: 1 })).toBe('{\n  "version": 1\n}\n')
})

it.each(['x' + 'a'.repeat(64), 'a'.repeat(65)])('refuses the digest %s', (digest) => {
  expect(digestSchema.safeParse(digest).success).toBe(false)
  expect(digestSchema.safeParse('a'.repeat(64)).success).toBe(true)
})

it('refuses a coverage that ends before it starts', () => {
  const coverage = { source: 'gharchive', status: 'consulted', reasons: [] }
  const reversed = { ...coverage, from: '2026-11-02', to: '2026-11-01' }

  expect(coverageSchema.safeParse(reversed).error?.issues[0].message).toBe(
    'Reversed coverage interval',
  )
})

it('refuses a month stored under the path of another month', () => {
  const misplaced = monthEntry({ filename: '2026/2026-11.json' })

  expect(monthEntrySchema.safeParse(misplaced).error?.issues[0].message).toBe(
    'Invalid monthly public path',
  )
})

it('refuses a store that lists the same month twice', () => {
  const repeated = { ...emptyManifest, months: [monthEntry(), monthEntry()] }

  expect(storageManifestBase.safeParse(repeated).error?.issues[0].message).toBe(
    'Duplicate months',
  )
})

it('accepts the actions of a month only from the newest to the oldest', () => {
  const [older, newer] = ['2026-11-30T12:00:00Z', '2026-11-30T13:00:00Z']

  expect(issuesOf(monthlySchema, november(newer, older))).toBeUndefined()
  expect(issuesOf(monthlySchema, november(older, newer))).toEqual([partitionIssue])
})

it('orders the actions of the same instant by their identity', () => {
  const instant = '2026-11-30T12:00:00Z'
  const month = november(instant, instant)
  const reversed = { ...month, events: month.events.toReversed() }

  expect(issuesOf(monthlySchema, month)).toBeUndefined()
  expect(issuesOf(monthlySchema, reversed)).toEqual([partitionIssue])
})

it('refuses an action repeated in a month, even with another time', () => {
  const month = november('2026-11-30T13:00:00Z', '2026-11-30T12:00:00Z')
  const events = month.events.map((event) => ({ ...event, id: 'event:0' }))

  expect(issuesOf(monthlySchema, { ...month, events })).toEqual([partitionIssue])
})
