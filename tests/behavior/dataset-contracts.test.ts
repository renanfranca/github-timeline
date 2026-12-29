import { expect, it } from 'vitest'

import {
  UnsupportedVersionError,
  detailFileSchema,
  detailSchema,
  detailTextLimit,
  manifestSchema,
  monthlySchema,
  publicEventSchema,
  publicMonthlySchema,
  publicVersion,
  repositoryEntrySchema,
  windowSchema,
  type Detail,
} from '../../src/timeline/dataset'
import { eventSchema } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { manifestWith, monthEntry } from '../fixtures/public-files'

const digest = 'a'.repeat(64)
const capturedAt = '2026-11-15T12:00:00Z'

function aDetail(id: string, text = 'Body'): Detail {
  return { id, kind: 'pr', text, capturedAt }
}

function aRepository(url: string) {
  return {
    id: 42,
    names: ['example/project'],
    fullName: 'example/project',
    description: null,
    language: 'TypeScript',
    topics: [],
    stars: 1,
    collectedAt: capturedAt,
    url,
  }
}

it('accepts single-day and open-ended display windows and rejects reversed ones', () => {
  expect(
    windowSchema.safeParse({ from: '2026-11-15', through: '2026-11-15' }).success,
  ).toBe(true)
  expect(windowSchema.safeParse({ from: '2026-11-15', through: null }).success).toBe(true)

  const reversed = windowSchema.safeParse({ from: '2026-11-16', through: '2026-11-15' })

  expect(reversed.success).toBe(false)
  expect(reversed.error?.issues[0]?.message).toBe('Reversed display window')
})

it('rejects monthly data containing an event outside its declared month', () => {
  const result = monthlySchema.safeParse({
    version: 1,
    month: '2026-12',
    events: [opening()],
  })

  expect(result.success).toBe(false)
  expect(result.error?.issues[0]).toMatchObject({
    code: 'custom',
    message: 'Invalid month partition, ordering, or duplicate ID',
  })
})

it('rejects an invalid public event with a custom schema issue', () => {
  const result = publicEventSchema.safeParse(opening({ url: 'http://example.com/bad' }))

  expect(result.success).toBe(false)
  expect(result.error?.issues[0]).toMatchObject({
    code: 'custom',
    message: 'Invalid public event',
  })
})

it('rejects a public manifest pointing to an unexpected repositories filename', () => {
  const result = manifestSchema.safeParse({
    version: publicVersion,
    lastUpdated: capturedAt,
    months: [],
    gaps: [],
    repositories: { filename: 'wrong.json', digest },
  })

  expect(result.success).toBe(false)
  expect(result.error?.issues[0]?.message).toBe('Invalid repository public path')
})

it('rejects a public manifest that lists the same month twice', () => {
  const repeated = manifestWith({ months: [monthEntry(), monthEntry()] })

  expect(manifestSchema.safeParse(repeated).error?.issues[0].message).toBe(
    'Duplicate months',
  )
})

it('rejects the texts of a month published under the path of another month', () => {
  const details = { filename: 'details/2026/2026-11.json', digest, count: 1 }
  const misplaced = manifestWith({ months: [monthEntry({ details })] })

  expect(manifestSchema.safeParse(misplaced).error?.issues[0].message).toBe(
    'Invalid detail public path',
  )
})

it('rejects a published action outside its month and an unknown detail mark', () => {
  const month = { version: publicVersion, month: '2026-12', events: [opening()] }

  expect(publicMonthlySchema.safeParse(month).success).toBe(false)
  expect(publicMonthlySchema.safeParse({ ...month, month: '2026-11' }).success).toBe(true)
  expect(publicEventSchema.safeParse({ ...opening(), details: 'yes' }).success).toBe(
    false,
  )
})

it('names unsupported public data versions clearly', () => {
  expect(new UnsupportedVersionError().message).toBe('Unsupported public data version')
})

it('enforces the exact detail text limit', () => {
  expect(detailSchema.safeParse(aDetail('d1', 'a'.repeat(detailTextLimit))).success).toBe(
    true,
  )

  const oversized = detailSchema.safeParse(aDetail('d1', 'a'.repeat(detailTextLimit + 1)))

  expect(oversized.success).toBe(false)
  expect(oversized.error?.issues[0]?.message).toBe('Detail text exceeds the limit')
})

it('rejects unordered or duplicate details in a public detail file', () => {
  const unordered = detailFileSchema.safeParse({
    version: publicVersion,
    month: '2026-11',
    details: [aDetail('b'), aDetail('a')],
  })
  const duplicate = detailFileSchema.safeParse({
    version: publicVersion,
    month: '2026-11',
    details: [aDetail('a'), aDetail('a')],
  })

  expect(unordered.success).toBe(false)
  expect(unordered.error?.issues[0]?.message).toBe('Unordered or duplicate details')
  expect(duplicate.success).toBe(false)
  expect(duplicate.error?.issues[0]?.message).toBe('Unordered or duplicate details')
})

it('rejects a repository entry whose link does not match its full name', () => {
  const result = repositoryEntrySchema.safeParse(
    aRepository('https://github.com/example/other'),
  )

  expect(result.success).toBe(false)
  expect(JSON.stringify(result.error?.issues)).toContain('Invalid repository link')
})

it('rejects URL repository-prefix spoofing with the event validation message', () => {
  const spoofed = eventSchema.safeParse(
    opening({ url: 'https://github.com/example/project-evil/pull/7' }),
  )

  expect(spoofed.success).toBe(false)
  expect(spoofed.error?.issues[0]).toMatchObject({
    code: 'custom',
    message: 'Invalid event date, public link, or identity',
  })
})
