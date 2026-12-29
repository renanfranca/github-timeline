import { localDate, parsePeriod } from '../../src/timeline/calendar'
import type { Coverage } from '../../src/timeline/dataset'
import { subjectId, subjectLogin, type TimelineEvent } from '../../src/timeline/events'

import { type GitHubRest, object, type JsonObject } from './adapters/github-rest'
import type { Capture } from './adapters/source-store'
import type { DayRange } from './day-progress'
import { Evidence, type Observation } from './evidence'
import type { KnownEvents } from './known-events'
import { normalizeEvent, sourceTimestamp } from './normalize'
import { caseless } from './repository-identity'
import { explicitlyPrivate } from './visibility'

export const firstArchiveDay = '2015-01-01'

const invalidRecord = 'archive-invalid-or-failed-record'

type SubjectRecord = { raw: JsonObject; timestamp: string }
type Outcome = Pick<Observation, 'events' | 'gaps' | 'retryable'>

function identityOf({ id }: JsonObject): string {
  return typeof id === 'string' || typeof id === 'number' ? String(id) : 'unresolved'
}

function isSubject(raw: JsonObject): boolean {
  const { id, login } = object(raw.actor)
  if (explicitlyPrivate(raw)) return false
  if (id !== undefined && id !== null) return identityOf({ id }) === String(subjectId)
  return typeof login === 'string' && caseless(login) === subjectLogin
}

function hasSupportedSchema({ version, schemaVersion }: JsonObject): boolean {
  return [version, schemaVersion].every((value) => value === undefined || value === 1)
}

export class ArchiveImport {
  readonly events: TimelineEvent[] = []
  readonly captures: Capture[] = []
  failed = false
  private readonly reasons = new Set<string>()
  private readonly months = new Set<string>()

  constructor(
    private readonly client: GitHubRest,
    private readonly known: KnownEvents,
    private readonly declared: DayRange | undefined,
    public excluded: number,
  ) {
    if (excluded) this.fail('archive-invalid-record')
    if (declared) this.months.add(declared.from.slice(0, 7))
  }

  async process(record: unknown): Promise<void> {
    const selected = this.select(record)
    if (!selected) {
      this.excluded++
      return
    }
    const { raw, timestamp } = selected
    const evidence = new Evidence(this.client)
    this.known.suppressed = false
    const outcome = await this.normalize(raw, evidence)
    if (!outcome.events.length) this.excluded++
    const { suppressed } = this.known
    const observation = { timestamp, suppressed, ...outcome }
    const captures = evidence.captures('gharchive', identityOf(raw), raw, observation)
    this.captures.push(...captures)
  }

  private select(record: unknown): SubjectRecord | undefined {
    try {
      const raw = object(record)
      const timestamp = sourceTimestamp(raw.created_at)
      const day = localDate(timestamp)
      if (!hasSupportedSchema(raw) || !this.covers(day)) return this.fail(invalidRecord)
      this.months.add(day.slice(0, 7))
      if (isSubject(raw)) return { raw, timestamp }
      this.reasons.add('unverified-resource')
      return undefined
    } catch {
      return this.fail(invalidRecord)
    }
  }

  private covers(day: string): boolean {
    const { from, to } = this.declared ?? { from: firstArchiveDay, to: day }
    return day >= from && day <= to
  }

  private async normalize(raw: JsonObject, evidence: Evidence): Promise<Outcome> {
    try {
      const options = { known: this.known, evidence }
      const { events, gaps } = await normalizeEvent(
        this.client,
        raw,
        'gharchive',
        options,
      )
      this.events.push(...events)
      this.known.add(events)
      gaps.forEach((reason) => this.reasons.add(reason))
      const retryable = gaps.some((reason) => reason.startsWith('unverified'))
      this.failed ||= retryable
      return { events, gaps, retryable }
    } catch {
      this.fail(invalidRecord)
      return { events: [], gaps: ['unverified-resource'], retryable: true }
    }
  }

  private fail(reason: string): undefined {
    this.failed = true
    this.reasons.add(reason)
    return undefined
  }

  coverage(): Coverage[] {
    const reasons = [this.extent(), ...this.reasons].sort()
    const complete = reasons.join() === 'archive-declared-full'
    return [...this.months].map((month) => {
      const { from, to } = parsePeriod(new URLSearchParams({ month }))
      const status = complete ? 'consulted' : 'partial'
      return { source: 'gharchive', from, to, status, reasons }
    })
  }

  private extent(): string {
    if (!this.declared) return 'archive-sample-only'
    return this.failed ? 'archive-declared-incomplete' : 'archive-declared-full'
  }
}
