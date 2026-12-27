import { expect, it } from 'vitest'

import {
  UnsupportedVersionError,
  detailFileSchema,
  detailSchema,
  detailTextLimit,
  manifestSchema,
  monthlySchema,
  publicEventSchema,
  publicVersion,
  repositoryEntrySchema,
  windowSchema,
  type Detail,
} from '../../src/timeline/dataset'
import {
  eventSchema,
  monthSchema,
  repositorySchema,
  subjectId,
  subjectLogin,
} from '../../src/timeline/events'
import { opening } from '../fixtures/activity'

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

it('exposes the timeline subject login and rejects unanchored event primitives', () => {
  expect(subjectLogin).toBe('renanfranca')
  expect(repositorySchema.safeParse({ name: 'bad!owner/repo' }).success).toBe(false)
  expect(monthSchema.safeParse('x2026-01').success).toBe(false)
  expect(
    eventSchema.safeParse(
      opening({ type: 'commit', resource: { sha: 'z' + 'a'.repeat(40) } }),
    ).success,
  ).toBe(false)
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

it('rejects invalid author and accepted_pr relationship combinations', () => {
  const renan = { id: subjectId, login: subjectLogin }
  const maintainer = { id: 9, login: 'maintainer' }

  for (const invalid of [
    opening({ relationship: 'author', author: renan }),
    opening({
      type: 'commit',
      relationship: 'author',
      resource: { sha: 'a'.repeat(40) },
      author: undefined,
    }),
    opening({
      type: 'commit',
      relationship: 'author',
      resource: { sha: 'a'.repeat(40) },
      author: maintainer,
    }),
    opening({ relationship: 'accepted_pr', actor: maintainer, author: renan }),
    opening({
      type: 'pr_merged',
      relationship: 'accepted_pr',
      actor: renan,
      author: renan,
    }),
    opening({
      type: 'pr_merged',
      relationship: 'accepted_pr',
      actor: maintainer,
      author: undefined,
    }),
    opening({
      type: 'pr_merged',
      relationship: 'accepted_pr',
      actor: maintainer,
      author: maintainer,
    }),
  ]) {
    const parsed = eventSchema.safeParse(invalid)
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues[0]).toMatchObject({
      code: 'custom',
      message: 'Invalid event date, public link, or identity',
    })
  }
})
