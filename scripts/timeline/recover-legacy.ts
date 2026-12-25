import type { TimelineEvent } from '../../src/timeline/events'
import type { Snapshot, SnapshotStore } from './adapters/snapshot-store'
import type { Capture } from './adapters/source-store'
import { GitHubRest, object } from './adapters/github-rest'
import { logicalHash, KnownEvents } from './known-events'
import { publicRepository, confirmedUnavailable, WithheldResource } from './visibility'
import type { Acquisition, PollState } from './synchronize'
import { utcBounds, type Period } from '../../src/timeline/calendar'
import { missingRanges } from './day-progress'
import { resourcePath } from './context'

function matches(event: TimelineEvent, record: Record<string, unknown>): boolean {
  const resource = event.resource
  if ('sha' in resource) return record.sha === resource.sha && object(record.author ?? {}).id === (event.author ?? event.actor).id
  if ('id' in resource) return String(record.id) === String(resource.id)
  if ('number' in resource) return String(record.number) === String(resource.number)
  return false
}

type Lane = 'rest-search' | 'rest-events'
type Recovered = { snapshot: Snapshot; failed: boolean; poll?: PollState }
export type LegacyRequest = {
  from: string
  through: string
  now: number
  poll: PollState | undefined
  search: (period: Period, known: KnownEvents) => Promise<Acquisition>
  feed: (period: Period, poll: PollState | undefined, known: KnownEvents) => Promise<Acquisition & { state?: PollState }>
}

const searchableTypes = ['commit', 'pr_opened', 'pr_merged', 'issue_opened']

function eligibleIn({ from, through }: LegacyRequest): (event: TimelineEvent) => boolean {
  return event => event.localDate >= from && event.localDate <= through
}

function missingEvents(snapshot: Snapshot, request: LegacyRequest): TimelineEvent[] {
  const eligible = eligibleIn(request)
  const { legacySources, legacyAttempts } = snapshot.manifest
  return snapshot.events.filter(event => eligible(event) && legacySources[logicalHash(event.id)] === 'missing')
    .sort((a, b) => (legacyAttempts[logicalHash(a.id)] ?? '').localeCompare(legacyAttempts[logicalHash(b.id)] ?? ''))
}

function feedEligible(day: string, now: number): boolean {
  return Date.parse(utcBounds({ kind: 'date', from: day, to: day }).end) > now - 30 * 86400000
}

function pendingDay(snapshot: Snapshot, { from, through, now }: LegacyRequest, source: Lane): string | undefined {
  return snapshot.manifest.legacyRecovery?.pending[source]
    ?.map(range => ({ from: range.from < from ? from : range.from, to: range.to > through ? through : range.to }))
    .filter(range => range.from <= range.to && (source !== 'rest-events' || feedEligible(range.to, now)))
    .map(range => source === 'rest-events' && !feedEligible(range.from, now) ? range.to : range.from)[0]
}

function nextDay(snapshot: Snapshot, request: LegacyRequest): string | undefined {
  return missingEvents(snapshot, request)[0]?.localDate ?? pendingDay(snapshot, request, 'rest-search') ?? pendingDay(snapshot, request, 'rest-events')
}

class LegacyRecovery {
  private failed = false
  private poll: PollState | undefined
  private readonly captures: Capture[] = []
  private readonly notes: Snapshot['manifest']['legacySources'] = {}
  private readonly period: Period
  private readonly eligible: (event: TimelineEvent) => boolean

  constructor(private readonly store: SnapshotStore, private snapshot: Snapshot, private readonly client: GitHubRest, private readonly request: LegacyRequest & { day: string }) {
    this.poll = request.poll
    this.period = { kind: 'date', from: request.day, to: request.day }
    this.eligible = eligibleIn(request)
  }

  async run(): Promise<Recovered> {
    const { day, now } = this.request
    const feedDeferred = await this.consult()
    const missing = missingEvents(this.snapshot, this.request)
    const selected = missing.filter(event => event.localDate === day).slice(0, 12)
    for (const events of this.groupResources(selected, missing, feedDeferred).values()) {
      if (this.client.retryAt > now || this.client.publicRetryAt > now) {
        this.failed = true
        break
      }
      await this.recoverResource(events)
    }
    return this.finish(selected)
  }

  private async consult(): Promise<boolean> {
    const { day, now } = this.request
    const sameDay = () => missingEvents(this.snapshot, this.request).filter(event => event.localDate === day)
    if (!this.covered('settled', 'rest-search') && (this.covered('pending', 'rest-search') ||
        sameDay().some(event => searchableTypes.includes(event.type)))) {
      this.retain('rest-search', await this.request.search(this.period, this.known()))
    }
    const feedNeeded = !this.covered('settled', 'rest-events') && (this.covered('pending', 'rest-events') ||
      sameDay().some(event => event.sourceRefs.some(ref => ref.source !== 'rest-search' && /^\d+$/.test(ref.id))))
    const feedDeferred = feedEligible(day, now) && feedNeeded && this.feedPaused()
    if (feedEligible(day, now) && feedNeeded && !feedDeferred) await this.consultFeed()
    return feedDeferred
  }

  private covered(state: 'settled' | 'pending', source: Lane): boolean {
    return !missingRanges(this.period, this.snapshot.manifest.legacyRecovery?.[state][source]).length
  }

  private feedPaused(): boolean {
    const { now } = this.request
    return Math.max(this.client.pollUntil, this.poll?.nextPollAt ?? 0) > now || this.client.retryAt > now
  }

  private known(): KnownEvents {
    return new KnownEvents(this.snapshot.events, this.snapshot.manifest.collector.exclusions)
  }

  private async consultFeed(): Promise<void> {
    const known = this.known()
    for (const capture of this.snapshot.sources) {
      if (capture.source === 'rest-events' && capture.record.type === 'PushEvent' && !capture.retryable) known.completedPushes.add(capture.identity)
    }
    const result = await this.request.feed(this.period, this.poll, known)
    this.retain('rest-events', result)
    this.poll = result.state
  }

  private retain(source: Lane, result: Acquisition): void {
    const records = result.captures.map(capture => ({
      ...capture, events: capture.events.filter(this.eligible), kind: 'later-recovery' as const,
    }))
    const complete = !result.failed && !missingRanges(this.period, result.settled).length
    const updated = this.store.update({
      events: result.events.filter(this.eligible), captures: records, preserveExisting: true,
      recoveryConsultation: { source, day: this.request.day, complete },
      successful: records.length > 0 || complete,
    })
    this.snapshot = updated
    this.failed ||= result.failed || updated.conflicts.length > 0
  }

  // Group resources, including PR opening and merge, across eligible legacy dates.
  private groupResources(selected: TimelineEvent[], missing: TimelineEvent[], feedDeferred: boolean): Map<string, TimelineEvent[]> {
    const groups = new Map<string, TimelineEvent[]>()
    for (const event of selected) {
      const path = resourcePath(event)
      if (!path) {
        if (!this.failed && !feedDeferred) this.notes[logicalHash(event.id)] = 'unavailable'
        continue
      }
      const key = (event.repository.id ?? event.repository.name.toLowerCase()) + path
      groups.set(key, missing.filter(other => other.repository.id === event.repository.id &&
        other.repository.name.toLowerCase() === event.repository.name.toLowerCase() && resourcePath(other) === path))
    }
    return groups
  }

  private async recoverResource(events: TimelineEvent[]): Promise<void> {
    try {
      this.captures.push(...await this.observeResource(events))
    } catch (error) {
      if (confirmedUnavailable(error)) {
        if (!this.failed) events.forEach(event => { this.notes[logicalHash(event.id)] = 'unavailable' })
      } else this.failed = true
    }
  }

  private async observeResource(events: TimelineEvent[]): Promise<Capture[]> {
    const first = events[0]
    const repository = await publicRepository(this.client, first.repository)
    const path = '/repos/' + repository.name + resourcePath(first)
    const { record, capturedAt } = await this.client.observeDetail(path, true)
    if (record.private === true || record.visibility === 'private' || record.visibility === 'internal' || !events.every(event => matches(event, record))) throw new WithheldResource()
    const repositoryObservation = await this.client.observeDetail('/repos/' + first.repository.name, true)
    // The public anonymous response is a later observation of the resource, with
    // the date of each associated historical action kept separately.
    return [...new Set(events.map(event => event.localDate))].flatMap((day): Capture[] => {
      const associated = events.filter(event => event.localDate === day)
      return [{
        source: first.sourceRefs[0].source, identity: path, day, capturedAt, kind: 'later-recovery',
        record, events: associated,
      }, {
        source: first.sourceRefs[0].source, identity: '/repos/' + first.repository.name, day, kind: 'later-recovery',
        ...repositoryObservation, events: associated,
      }]
    })
  }

  private finish(selected: TimelineEvent[]): Recovered {
    // Explicitly retain source-date metadata, even when an accepted legacy row
    // was acquired through a different source window.
    const updated = this.store.update({
      captures: this.captures, legacySources: this.notes,
      legacyAttempts: Object.fromEntries(selected.map(event => [logicalHash(event.id), new Date(this.request.now).toISOString()])),
      successful: this.captures.length > 0,
    })
    return { snapshot: updated, failed: this.failed || updated.conflicts.length > 0, poll: this.poll }
  }
}

export async function recoverLegacy(store: SnapshotStore, snapshot: Snapshot, client: GitHubRest, request: LegacyRequest): Promise<Recovered> {
  const day = nextDay(snapshot, request)
  if (!day) return { snapshot, failed: false, poll: request.poll }
  return new LegacyRecovery(store, snapshot, client, { ...request, day }).run()
}
