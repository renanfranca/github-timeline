import { subjectId, type TimelineEvent } from '../../src/timeline/events'

import { dayOf, inBounds, periodOf, recordKey, type Bounds } from './acquisition'
import { type GitHubRest, object, type JsonObject } from './adapters/github-rest'
import { isSourceObject, type Capture } from './adapters/source-store'
import type { DayOutcomes } from './day-outcomes'
import type { DayRange } from './day-progress'
import { Evidence } from './evidence'
import type { KnownEvents } from './known-events'
import { identity, normalizeSearch } from './normalize'
import type { SearchAction } from './normalize-primitives'
import { actionTimeOf } from './search-candidate'
import { explicitlyPrivate } from './visibility'

type Sighting = { timestamp?: string; candidate?: TimelineEvent; retryable: boolean }
type Hit = { raw: JsonObject; action: SearchAction; selected: Bounds }

function ownRecord(value: unknown, action: SearchAction): JsonObject | undefined {
  const raw = object(value)
  if (explicitlyPrivate(raw)) return undefined
  const account = action === 'commit' ? raw.author : raw.user
  return !account || identity(account).id === subjectId ? raw : undefined
}

function hitTime({ raw, action }: Hit): string | undefined {
  const time = actionTimeOf(raw, action)
  return typeof time === 'string' && Number.isFinite(Date.parse(time)) ? time : undefined
}

function scopeOf(raw: JsonObject, candidate: TimelineEvent | undefined): string {
  if (candidate) return candidate.repository.name
  const { repository, repository_url: url } = raw
  const scope = url ?? (isSourceObject(repository) ? repository.full_name : undefined)
  return typeof scope === 'string' ? scope : 'unresolved'
}

function affectedBy(timestamp: string | undefined, selected: Bounds): DayRange {
  return timestamp ? dayOf(timestamp) : periodOf(selected)
}

function gapsOf({ retryable }: Sighting, evidence: Evidence): string[] {
  if (retryable) return ['unverified-resource']
  return evidence.optionalFailure ? ['optional-detail-unavailable'] : []
}

export class SearchHits {
  readonly events: TimelineEvent[] = []
  readonly captures: Capture[] = []

  constructor(
    private readonly client: GitHubRest,
    private readonly known: KnownEvents,
    private readonly outcomes: DayOutcomes,
  ) {}

  async process(
    value: unknown,
    action: SearchAction,
    selected: Bounds,
    capturedAt: string,
  ): Promise<void> {
    this.known.suppressed = false
    const read = (): JsonObject | undefined => ownRecord(value, action)
    const raw = this.outcomes.attempt(periodOf(selected), read)
    if (!raw) return
    const evidence = new Evidence(this.client, capturedAt)
    const hit = { raw, action, selected }
    const sighting = await this.sight(hit, evidence)
    if (sighting) this.capture(hit, sighting, evidence)
  }

  // Gives nothing for a hit whose own time lies outside the selected bounds.
  private async sight(hit: Hit, evidence: Evidence): Promise<Sighting | undefined> {
    const { selected } = hit
    const read = (): Pick<Sighting, 'timestamp'> => ({ timestamp: hitTime(hit) })
    const dated = this.outcomes.attempt(periodOf(selected), read)
    if (!dated) return { retryable: true }
    const { timestamp } = dated
    if (timestamp && !inBounds(timestamp, selected)) return undefined
    return this.resolve(hit, timestamp, evidence)
  }

  private async resolve(
    { raw, action, selected }: Hit,
    timestamp: string | undefined,
    evidence: Evidence,
  ): Promise<Sighting> {
    const { client, known, outcomes } = this
    const affected = affectedBy(timestamp, selected)
    try {
      const candidate = await normalizeSearch(client, raw, action, { known, evidence })
      if (!candidate || !inBounds(candidate.timestamp, selected)) {
        return { timestamp, candidate, retryable: false }
      }
      this.accept(candidate, affected, evidence)
      return { timestamp: timestamp ?? candidate.timestamp, candidate, retryable: false }
    } catch {
      outcomes.note(affected, 'unverified-resource', true)
      return { timestamp, retryable: true }
    }
  }

  private accept(candidate: TimelineEvent, affected: DayRange, evidence: Evidence): void {
    this.events.push(candidate)
    this.known.add([candidate])
    if (evidence.optionalFailure) {
      this.outcomes.note(affected, 'optional-detail-unavailable')
    }
  }

  private capture(hit: Hit, sighting: Sighting, evidence: Evidence): void {
    const { raw, action, selected } = hit
    const { timestamp, candidate, retryable } = sighting
    const key = recordKey(raw.id ?? raw.sha ?? raw.number)
    const name = `${action}:${scopeOf(raw, candidate)}:${key}`
    const records = evidence.captures('rest-search', name, raw, {
      timestamp: timestamp ?? selected.start,
      events: candidate ? [candidate] : [],
      suppressed: this.known.suppressed,
      retryable,
      gaps: gapsOf(sighting, evidence),
    })
    const { from, to } = periodOf(selected)
    const undated = { actionRange: { from, to }, dateUnknown: true as const }
    this.captures.push(
      ...records.map((record) => (timestamp ? record : { ...record, ...undated })),
    )
  }
}
