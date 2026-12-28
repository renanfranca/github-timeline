import { truncateSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { archiveQuery } from '../../scripts/timeline/adapters/gharchive'
import { archivedStar, coverageOf, importLines } from '../fixtures/archive-import'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-archive-file-')
const largestFile = 64 * 1024 * 1024
const largestLine = 1024 * 1024
const star = JSON.stringify(archivedStar())
const laterStar = JSON.stringify(
  archivedStar({ id: '101', created_at: '2026-11-02T12:00:00Z' }),
)

const importContents = (contents: string) =>
  importLines(temporaryRoot(), [contents]).run()

function importFileOf(size: number) {
  const root = temporaryRoot()
  const { run } = importLines(root, [])
  truncateSync(join(root, 'events.ndjson'), size)
  return run()
}

function starOf(size: number): string {
  const empty = JSON.stringify(archivedStar({ payload: { action: 'started', note: '' } }))
  const missing = size - Buffer.byteLength(empty)
  const note = 'é'.repeat(Math.floor(missing / 2)) + 'x'.repeat(missing % 2)
  return JSON.stringify(archivedStar({ payload: { action: 'started', note } }))
}

it('selects the complete rows of the subject from the UTC partitions of a local month', () => {
  expect(archiveQuery('2026-11'))
    .toBe(`-- Confirm the actual BigQuery schemas and dry-run cost before execution.
WITH source AS (
  SELECT * FROM \`githubarchive.month.202611\`
  UNION ALL
  SELECT * FROM \`githubarchive.day.20261201\`
)
SELECT * FROM source
WHERE created_at >= TIMESTAMP('2026-11-01T03:00:00Z')
  AND created_at < TIMESTAMP('2026-12-01T03:00:00Z')
  AND (actor.id = 6011616 OR (actor.id IS NULL AND LOWER(actor.login) = 'renanfranca'))
ORDER BY created_at, id;`)
})

it('writes archive queries from January 2015 onward', () => {
  expect(archiveQuery('2015-01')).toContain('`githubarchive.month.201501`')
  expect(() => archiveQuery('2014-12')).toThrow(
    'Pre-2015 GH Archive Timeline API schema requires separate verification',
  )
  expect(() => archiveQuery('2026-13')).toThrow()
})

it.each([
  ['a JSON array', `[${star},${laterStar}]`],
  ['a JSON array after blank lines', `\n  \n[${star},\n${laterStar}]`],
  ['one record per line', `${star}\n${laterStar}`],
  ['Windows lines separated by blank ones', `${star}\r\n\r\n   \r\n${laterStar}\r\n`],
])('imports every record of %s', async (_, contents) => {
  const result = await importContents(contents)

  expect(result).toMatchObject({ accepted: 2, excluded: 0, failed: false })
})

it('imports nothing from a blank file', async () => {
  const result = await importContents('  \n \n')

  expect(result).toMatchObject({ accepted: 0, excluded: 0, failed: false })
})

it('refuses a truncated JSON array', async () => {
  await expect(importContents(`[${star},`)).rejects.toThrow(
    'Malformed or truncated JSON archive',
  )
})

it('keeps the valid lines of an archive and counts the others', async () => {
  const result = await importContents(`${star}\n{"truncated"\n${laterStar}`)

  expect(result).toMatchObject({ accepted: 2, excluded: 1, failed: true })
})

it('accepts a record of 1 MiB and never reads a larger one', async () => {
  const largest = await importContents(starOf(largestLine))
  const oversized = await importContents(`${starOf(largestLine + 1)}\n${laterStar}`)

  expect(largest).toMatchObject({ accepted: 1, excluded: 0 })
  expect(oversized).toMatchObject({ accepted: 1, excluded: 1 })
  expect(coverageOf(oversized.snapshot)?.reasons).toEqual([
    'archive-invalid-record',
    'archive-sample-only',
  ])
})

it('reads a file of 64 MiB and refuses a larger one', async () => {
  const largest = await importFileOf(largestFile)

  expect(largest).toMatchObject({ accepted: 0, excluded: 1 })
  await expect(importFileOf(largestFile + 1)).rejects.toThrow(
    'Archive exceeds the bounded 64 MiB import size; split into partial batches',
  )
})
