import { localDate, parsePeriod } from '../../src/timeline/calendar'
import type { Coverage } from '../../src/timeline/dataset'
import type { TimelineEvent } from '../../src/timeline/events'
import { readArchive } from './adapters/gharchive'
import { GitHubRest, object } from './adapters/github-rest'
import { SnapshotStore } from './adapters/snapshot-store'
import { normalizeEvent, sourceTimestamp } from './normalize'
import { KnownEvents } from './known-events'
import { confirmedUnavailable } from './visibility'

export async function importHistory(store: SnapshotStore, client: GitHubRest, file: string, declaredMonth?: string) {
  const declared = declaredMonth ? parsePeriod(new URLSearchParams({ month: declaredMonth }), '') : undefined
  if (declaredMonth && declaredMonth < '2015-01') throw new Error('Pre-2015 archive schema requires separate verification')
  const input = readArchive(file)
  const previous = store.recover()
  const known = new KnownEvents(previous.events, previous.manifest.collector.exclusions)
  const events: TimelineEvent[] = []
  const reasons = new Set<string>([declaredMonth ? 'archive-declared-full' : 'archive-sample-only'])
  const observedMonths = new Set<string>(declaredMonth ? [declaredMonth] : [])
  let failed = input.invalid > 0
  if (input.invalid) reasons.add('archive-invalid-record')
  const resolved = await client.detail('/users/renanfranca')
  if (resolved.id !== 6011616 || resolved.login !== 'renanfranca' || resolved.created_at !== '2013-11-22T16:03:44Z') throw new Error('GitHub account identity mismatch')
  let excluded = input.invalid
  for (const record of input.records) {
    try {
      const raw = object(record)
      if (raw.version !== undefined && raw.version !== 1 || raw.schemaVersion !== undefined && raw.schemaVersion !== 1) throw new Error('Unsupported archive schema')
      const day = localDate(sourceTimestamp(raw.created_at))
      if (day.slice(0, 7) < '2015-01' || declared && (day < declared.from || day > declared.to)) throw new Error('Archive record outside supported declared period')
      observedMonths.add(day.slice(0, 7))
      const result = await normalizeEvent(client, raw, 'gharchive', known)
      events.push(...result.events)
      known.add(result.events)
      result.gaps.forEach(reason => reasons.add(reason))
      if (!result.events.length) excluded++
      if (result.gaps.some(reason => reason.startsWith('unverified'))) failed = true
    } catch (error) {
      excluded++
      if (confirmedUnavailable(error)) reasons.add('unverified-resource')
      else {
        failed = true
        reasons.add('archive-invalid-or-failed-record')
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
    events, coverage, preserveExisting: true, successful: !failed || events.length > 0,
    settled: declared && !failed ? { gharchive: [{ from: declared.from, to: declared.to }] } : undefined,
  })
  return { snapshot, failed: failed || snapshot.conflicts.length > 0, excluded, accepted: events.length }
}
