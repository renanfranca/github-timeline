import { localDate, parsePeriod } from '../../src/timeline/calendar'
import type { Coverage } from '../../src/timeline/dataset'
import type { TimelineEvent } from '../../src/timeline/events'
import { readArchive } from './adapters/gharchive'
import { GitHubRest, object, type JsonObject } from './adapters/github-rest'
import { SnapshotStore } from './adapters/snapshot-store'
import { normalizeEvent, sourceTimestamp } from './normalize'
import { Evidence } from './evidence'
import type { Capture } from './adapters/source-store'
import { KnownEvents } from './known-events'
import { confirmedUnavailable, explicitlyPrivate } from './visibility'

type Scope = { declaredMonth?: string; declared?: ReturnType<typeof parsePeriod> }
type RecordOutcome = { relevant: boolean; timestamp?: string; projected: TimelineEvent[]; gaps: string[]; retryable: boolean }

async function verifyAccount(client: GitHubRest): Promise<void> {
  const resolved = await client.detail('/users/renanfranca')
  if (resolved.id !== 6011616 || resolved.login !== 'renanfranca' || resolved.created_at !== '2013-11-22T16:03:44Z') throw new Error('GitHub account identity mismatch')
}

function isSubject(raw: JsonObject): boolean {
  const actor = object(raw.actor)
  return !explicitlyPrivate(raw) && (String(actor.id) === '6011616' || actor.id == null && typeof actor.login === 'string' && actor.login.toLowerCase() === 'renanfranca')
}

class ArchiveImport {
  readonly events: TimelineEvent[] = []
  readonly captures: Capture[] = []
  private readonly reasons: Set<string>
  private readonly observedMonths: Set<string>
  failed: boolean
  excluded: number

  constructor(private readonly client: GitHubRest, private readonly known: KnownEvents, private readonly scope: Scope, invalid: number) {
    this.reasons = new Set<string>([scope.declaredMonth ? 'archive-declared-full' : 'archive-sample-only'])
    this.observedMonths = new Set<string>(scope.declaredMonth ? [scope.declaredMonth] : [])
    this.failed = invalid > 0
    if (invalid) this.reasons.add('archive-invalid-record')
    this.excluded = invalid
  }

  async process(record: unknown): Promise<void> {
    const evidence = new Evidence(this.client)
    const outcome: RecordOutcome = { relevant: false, projected: [], gaps: [], retryable: false }
    this.known.suppressed = false
    try {
      await this.normalize(record, evidence, outcome)
    } catch (error) {
      this.reject(error, outcome)
    } finally {
      this.capture(record, evidence, outcome)
    }
  }

  private async normalize(record: unknown, evidence: Evidence, outcome: RecordOutcome): Promise<void> {
    const raw = object(record)
    if (raw.version !== undefined && raw.version !== 1 || raw.schemaVersion !== undefined && raw.schemaVersion !== 1) throw new Error('Unsupported archive schema')
    outcome.timestamp = sourceTimestamp(raw.created_at)
    this.observe(localDate(outcome.timestamp))
    outcome.relevant = isSubject(raw)
    if (!outcome.relevant) {
      this.excluded++
      this.reasons.add('unverified-resource')
      return
    }
    const result = await normalizeEvent(this.client, raw, 'gharchive', { known: this.known, comparePush: false, evidence })
    outcome.projected = result.events
    outcome.gaps = result.gaps
    outcome.retryable = result.gaps.some(reason => reason.startsWith('unverified'))
    this.events.push(...result.events)
    this.known.add(result.events)
    result.gaps.forEach(reason => this.reasons.add(reason))
    if (!result.events.length) this.excluded++
    if (outcome.retryable) this.failed = true
  }

  private observe(day: string): void {
    const { declared } = this.scope
    if (day.slice(0, 7) < '2015-01' || declared && (day < declared.from || day > declared.to)) throw new Error('Archive record outside supported declared period')
    this.observedMonths.add(day.slice(0, 7))
  }

  private reject(error: unknown, outcome: RecordOutcome): void {
    this.excluded++
    outcome.gaps = ['unverified-resource']
    outcome.retryable = outcome.relevant || !confirmedUnavailable(error)
    if (confirmedUnavailable(error) && !outcome.relevant) this.reasons.add('unverified-resource')
    else {
      this.failed = true
      this.reasons.add('archive-invalid-or-failed-record')
    }
  }

  private capture(record: unknown, evidence: Evidence, outcome: RecordOutcome): void {
    if (!outcome.relevant || !outcome.timestamp) return
    const id = object(record).id
    const identity = typeof id === 'string' || typeof id === 'number' ? String(id) : 'unresolved'
    const { timestamp, projected: events, retryable, gaps } = outcome
    this.captures.push(...evidence.captures('gharchive', identity, record, { timestamp, events, suppressed: this.known.suppressed, retryable, gaps }))
  }

  coverage(): Coverage[] {
    if (this.scope.declared && this.failed) {
      this.reasons.delete('archive-declared-full')
      this.reasons.add('archive-declared-incomplete')
    }
    return [...this.observedMonths].sort().map(month => {
      const period = parsePeriod(new URLSearchParams({ month }), '')
      return {
        source: 'gharchive', from: period.from, to: period.to,
        status: this.scope.declaredMonth && !this.failed && this.reasons.size === 1 ? 'consulted' : 'partial',
        reasons: [...this.reasons].sort(),
      }
    })
  }
}

export async function importHistory(store: SnapshotStore, client: GitHubRest, file: string, declaredMonth?: string) {
  const declared = declaredMonth ? parsePeriod(new URLSearchParams({ month: declaredMonth }), '') : undefined
  if (declaredMonth && declaredMonth < '2015-01') throw new Error('Pre-2015 archive schema requires separate verification')
  const input = readArchive(file)
  const previous = store.recover()
  const known = new KnownEvents(previous.events, previous.manifest.collector.exclusions)
  const archive = new ArchiveImport(client, known, { declaredMonth, declared }, input.invalid)
  await verifyAccount(client)
  for (const record of input.records) await archive.process(record)
  const { events, captures, failed } = archive
  const snapshot = store.update({
    events, captures, coverage: archive.coverage(), preserveExisting: true, successful: !failed || events.length > 0,
    settled: declared && !failed ? { gharchive: [{ from: declared.from, to: declared.to }] } : undefined,
  })
  return { snapshot, failed: failed || snapshot.conflicts.length > 0, excluded: archive.excluded, accepted: events.length }
}
