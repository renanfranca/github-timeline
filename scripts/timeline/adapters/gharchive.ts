import { readFileSync, statSync } from 'node:fs'

import { parsePeriod, utcBounds } from '../../../src/timeline/calendar'

import { array } from './json-values'
import { parseSourceJson } from './source-store'

const maxFileBytes = 64 * 1024 * 1024
const maxLineBytes = 1024 * 1024

export function archiveQuery(month: string): string {
  const { start, end } = utcBounds(parsePeriod(new URLSearchParams({ month })))
  if (month < '2015-01') {
    throw new Error(
      'Pre-2015 GH Archive Timeline API schema requires separate verification',
    )
  }
  const utcMonth = month.replace('-', '')
  const adjacentDay = end.slice(0, 10).replaceAll('-', '')
  return `-- Confirm the actual BigQuery schemas and dry-run cost before execution.
WITH source AS (
  SELECT * FROM \`githubarchive.month.${utcMonth}\`
  UNION ALL
  SELECT * FROM \`githubarchive.day.${adjacentDay}\`
)
SELECT * FROM source
WHERE created_at >= TIMESTAMP('${start}')
  AND created_at < TIMESTAMP('${end}')
  AND (actor.id = 6011616 OR (actor.id IS NULL AND LOWER(actor.login) = 'renanfranca'))
ORDER BY created_at, id;`
}

export function readArchive(file: string): { records: unknown[]; invalid: number } {
  if (statSync(file).size > maxFileBytes) {
    throw new Error(
      'Archive exceeds the bounded 64 MiB import size; split into partial batches',
    )
  }
  const contents = readFileSync(file, 'utf8').trim()
  if (contents.startsWith('[')) return { records: parseArray(contents), invalid: 0 }
  const lines = contents.split(/\r?\n/).filter((line) => line.trim())
  const records = lines.flatMap(recordsIn)
  return { records, invalid: lines.length - records.length }
}

function parseArray(contents: string): unknown[] {
  try {
    return array(parseSourceJson(contents))
  } catch {
    throw new Error('Malformed or truncated JSON archive')
  }
}

function recordsIn(line: string): unknown[] {
  if (Buffer.byteLength(line) > maxLineBytes) return []
  try {
    return [parseSourceJson(line)]
  } catch {
    return []
  }
}
