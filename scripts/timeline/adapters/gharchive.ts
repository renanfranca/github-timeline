import { parseSourceJson } from './source-store'
import { readFileSync, statSync } from 'node:fs'
import { parsePeriod, utcBounds } from '../../../src/timeline/calendar'

export function archiveQuery(month: string): string {
  const period = parsePeriod(new URLSearchParams({ month }), '')
  if (month < '2015-01') throw new Error('Pre-2015 GH Archive Timeline API schema requires separate verification')
  const { start, end } = utcBounds(period)
  const utcMonth = month.replace('-', '')
  const adjacent = end.slice(0, 10).replaceAll('-', '')
  const columns = '*'
  return [
    '-- Confirm the actual BigQuery schemas and dry-run cost before execution.',
    'WITH source AS (',
    '  SELECT ' + columns + ' FROM `githubarchive.month.' + utcMonth + '`',
    '  UNION ALL',
    '  SELECT ' + columns + ' FROM `githubarchive.day.' + adjacent + '`',
    ')',
    'SELECT ' + columns + ' FROM source',
    "WHERE created_at >= TIMESTAMP('" + start + "')",
    "  AND created_at < TIMESTAMP('" + end + "')",
    "  AND (actor.id = 6011616 OR (actor.id IS NULL AND LOWER(actor.login) = 'renanfranca'))",
    'ORDER BY created_at, id;',
  ].join('\n')
}

const maxFileBytes = 64 * 1024 * 1024
const maxLineBytes = 1024 * 1024
export function readArchive(file: string): { records: unknown[]; invalid: number } {
  if (statSync(file).size > maxFileBytes) throw new Error('Archive exceeds the bounded 64 MiB import size; split into partial batches')
  const contents = readFileSync(file, 'utf8').trim()
  if (!contents) return { records: [], invalid: 0 }
  if (contents.startsWith('[')) {
    let parsed: unknown
    try { parsed = parseSourceJson(contents) } catch { throw new Error('Malformed or truncated JSON archive') }
    if (!Array.isArray(parsed)) throw new Error('Expected JSON array or NDJSON records')
    return { records: parsed, invalid: 0 }
  }
  const records: unknown[] = []
  let invalid = 0
  for (const line of contents.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      if (Buffer.byteLength(line) > maxLineBytes) throw new Error('Oversized record')
      records.push(parseSourceJson(line))
    } catch { invalid++ }
  }
  return { records, invalid }
}
