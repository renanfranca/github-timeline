import { localDate, parsePeriod } from '../../src/timeline/calendar'
import type { Coverage } from '../../src/timeline/dataset'
import type { TimelineEvent } from '../../src/timeline/events'
import { readArchive } from './adapters/gharchive'
import { GitHubRest, object } from './adapters/github-rest'
import { SnapshotStore } from './adapters/snapshot-store'
import { normalizeEvent, sourceTimestamp } from './normalize'
import { Evidence } from './evidence'
import type { Capture } from './adapters/source-store'
import { KnownEvents } from './known-events'
import { confirmedUnavailable, explicitlyPrivate } from './visibility'

export async function importHistory(store: SnapshotStore, client: GitHubRest, file: string, declaredMonth?: string) {
  const declared = declaredMonth ? parsePeriod(new URLSearchParams({ month: declaredMonth }), '') : undefined
  if (declaredMonth && declaredMonth < '2015-01') throw new Error('Pre-2015 archive schema requires separate verification')
  const input = readArchive(file)
  const previous = store.recover()
  const known = new KnownEvents(previous.events, previous.manifest.collector.exclusions)
  const events: TimelineEvent[] = []
  const captures: Capture[] = []
  const reasons = new Set<string>([declaredMonth ? 'archive-declared-full' : 'archive-sample-only'])
  const observedMonths = new Set<string>(declaredMonth ? [declaredMonth] : [])
  let failed = input.invalid > 0
  if (input.invalid) reasons.add('archive-invalid-record')
  const resolved = await client.detail('/users/renanfranca')
  if (resolved.id !== 6011616 || resolved.login !== 'renanfranca' || resolved.created_at !== '2013-11-22T16:03:44Z') throw new Error('GitHub account identity mismatch')
  let excluded = input.invalid
  for (const record of input.records) {
    const evidence = new Evidence(client)
    let relevant = false
    let timestamp: string | undefined
    let projected: TimelineEvent[] = []
    let gaps: string[] = []
    let retryable = false
    known.suppressed = false
    try {
      const raw = object(record)
      if (raw.version !== undefined && raw.version !== 1 || raw.schemaVersion !== undefined && raw.schemaVersion !== 1) throw new Error('Unsupported archive schema')
      timestamp = sourceTimestamp(raw.created_at)
      const day = localDate(timestamp)
      if (day.slice(0, 7) < '2015-01' || declared && (day < declared.from || day > declared.to)) throw new Error('Archive record outside supported declared period')
      observedMonths.add(day.slice(0, 7))
      const actor = object(raw.actor)
      relevant = !explicitlyPrivate(raw) && (String(actor.id) === '6011616' || actor.id == null && typeof actor.login === 'string' && actor.login.toLowerCase() === 'renanfranca')
      if (!relevant) { excluded++; reasons.add('unverified-resource'); continue }
      const result = await normalizeEvent(client, raw, 'gharchive', known, false, evidence)
      projected = result.events
      gaps = result.gaps
      retryable = gaps.some(reason => reason.startsWith('unverified'))
      events.push(...result.events)
      known.add(result.events)
      result.gaps.forEach(reason => reasons.add(reason))
      if (!result.events.length) excluded++
      if (result.gaps.some(reason => reason.startsWith('unverified'))) failed = true
    } catch (error) {
      excluded++
      gaps = ['unverified-resource']
      retryable = relevant || !confirmedUnavailable(error)
      if (confirmedUnavailable(error) && !relevant) reasons.add('unverified-resource')
      else {
        failed = true
        reasons.add('archive-invalid-or-failed-record')
      }
    } finally {
      if (relevant && timestamp) {
        const id = object(record).id
        captures.push(...evidence.captures('gharchive', typeof id === 'string' || typeof id === 'number' ? String(id) : 'unresolved', timestamp, record, projected, known.suppressed, retryable, gaps))
      }
    }
  }
  if (declared && failed) {
    reasons.delete('archive-declared-full')
    reasons.add('archive-declared-incomplete')
  }
  const coverage: Coverage[] = [...observedMonths].sort().map(month => {
    const period = parsePeriod(new URLSearchParams({ month }), '')
    return {
      source: 'gharchive', from: period.from, to: period.to,
      status: declaredMonth && !failed && reasons.size === 1 ? 'consulted' : 'partial',
      reasons: [...reasons].sort(),
    }
  })
  const snapshot = store.update({
    events, captures, coverage, preserveExisting: true, successful: !failed || events.length > 0,
    settled: declared && !failed ? { gharchive: [{ from: declared.from, to: declared.to }] } : undefined,
  })
  return { snapshot, failed: failed || snapshot.conflicts.length > 0, excluded, accepted: events.length }
}
