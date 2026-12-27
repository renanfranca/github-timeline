import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parsePeriod } from '../../../src/timeline/calendar'
import {
  detailFileSchema, detailFilename, manifestSchema, monthlySchema, publicMonthlySchema,
  publicVersion, repositoriesFilename, repositoryFileSchema, serialize,
  type Manifest, type PublicEvent,
} from '../../../src/timeline/dataset'
import { compareText, type TimelineEvent } from '../../../src/timeline/events'
import { ContextIndex } from '../context'
import { digest, type Snapshot, type StorageManifest } from './snapshot-storage'

type ProjectedMonth = {
  files: Array<[string, string]>
  monthEntry: Manifest['months'][number]
  events: TimelineEvent[]
}

function projectMonth(
  entry: StorageManifest['months'][number],
  window: StorageManifest['window'],
  objectsPath: string,
  context: ContextIndex,
): ProjectedMonth | undefined {
  const period = parsePeriod(new URLSearchParams({ month: entry.month }), '')
  const from = window.from && window.from > period.from ? window.from : period.from
  const to = window.through && window.through < period.to ? window.through : period.to
  if (from > to) return undefined
  const coverage = entry.coverage.filter(record => record.from <= to && record.to >= from).map(record => ({
    ...record,
    from: record.from < from ? from : record.from,
    to: record.to > to ? to : record.to,
  }))
  const canonical = monthlySchema.parse(JSON.parse(readFileSync(join(objectsPath, entry.digest + '.json'), 'utf8')))
  const events = canonical.events.filter(event => event.localDate >= from && event.localDate <= to)
  if ((from !== period.from || to !== period.to) && !events.length && !coverage.length) return undefined
  const details = events.flatMap(event => context.detail(event) ?? []).sort((a, b) => compareText(a.id, b.id))
  const flagged = new Set(details.map(detail => detail.id))
  const rows: PublicEvent[] = events.map(event => flagged.has(event.id) ? { ...event, details: true } : event)
  const bytes = serialize(publicMonthlySchema.parse({ version: publicVersion, month: entry.month, events: rows }))
  const files: Array<[string, string]> = [[entry.filename, bytes]]
  let detailEntry: Manifest['months'][number]['details']
  if (details.length) {
    const filename = detailFilename(entry.month)
    const detailBytes = serialize(detailFileSchema.parse({ version: publicVersion, month: entry.month, details }))
    files.push([filename, detailBytes])
    detailEntry = { filename, digest: digest(detailBytes), count: details.length }
  }
  const monthEntry = { ...entry, count: events.length, coverage, digest: digest(bytes), ...(detailEntry ? { details: detailEntry } : {}) }
  return { files, monthEntry, events }
}

export function projectSnapshot(snapshot: Snapshot, objectsPath: string): Map<string, string> {
  const { lastUpdated, window, recentThrough } = snapshot.manifest
  const files = new Map<string, string>()
  const months: Manifest['months'] = []
  const context = new ContextIndex(snapshot.sources, snapshot.manifest.context)
  const projected: TimelineEvent[] = []
  for (const entry of snapshot.manifest.months) {
    const result = projectMonth(entry, window, objectsPath, context)
    if (!result) continue
    for (const [name, bytes] of result.files) files.set(name, bytes)
    projected.push(...result.events)
    months.push(result.monthEntry)
  }
  let repositories: Manifest['repositories'] = null
  if (projected.length) {
    const bytes = serialize(repositoryFileSchema.parse({ version: publicVersion, repositories: context.repositories(projected) }))
    files.set(repositoriesFilename, bytes)
    repositories = { filename: repositoriesFilename, digest: digest(bytes) }
  }
  const gaps = months.some(month => month.coverage.some(record => record.reasons.includes('identity-conflict')))
    ? ['Unresolved event identity conflict'] : []
  const manifest = manifestSchema.parse({ version: publicVersion, lastUpdated, window, recentThrough, months, gaps, repositories })
  files.set('manifest.json', serialize(manifest))
  return files
}
