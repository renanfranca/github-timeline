import type { TimelineEvent } from '../../src/timeline/events'
import type { Snapshot, SnapshotStore } from './adapters/snapshot-store'
import type { Capture } from './adapters/source-store'
import { GitHubRest, object } from './adapters/github-rest'
import { logicalHash, KnownEvents } from './known-events'
import { publicRepository, confirmedUnavailable, WithheldResource } from './visibility'
import type { Acquisition, PollState } from './synchronize'
import type { Period } from '../../src/timeline/calendar'

function pathFor(event: TimelineEvent): string | undefined {
  switch (event.type) {
    case 'pr_opened': case 'pr_merged': case 'pr_closed': case 'pr_reopened':
      return '/pulls/' + event.resource.number
    case 'issue_opened': case 'issue_closed': case 'issue_reopened':
      return '/issues/' + event.resource.number
    case 'commit': return '/commits/' + event.resource.sha
    case 'review': return '/pulls/' + event.resource.number + '/reviews/' + event.resource.id
    case 'review_comment': return '/pulls/comments/' + event.resource.id
    case 'issue_comment': return '/issues/comments/' + event.resource.id
    case 'release': return '/releases/' + event.resource.id
    default: return undefined
  }
}

function matches(event: TimelineEvent, record: Record<string, unknown>): boolean {
  const resource = event.resource
  if ('sha' in resource) return record.sha === resource.sha && object(record.author ?? {}).id === (event.author ?? event.actor).id
  if ('id' in resource) return String(record.id) === String(resource.id)
  if ('number' in resource) return String(record.number) === String(resource.number)
  return false
}

export async function recoverLegacy(
  store: SnapshotStore, snapshot: Snapshot, client: GitHubRest, from: string, through: string, now: number, poll: PollState | undefined,
  search: (client: GitHubRest, period: Period, known: KnownEvents) => Promise<Acquisition>,
  feed: (client: GitHubRest, period: Period, poll: PollState | undefined, now: number, known: KnownEvents) => Promise<Acquisition & { state?: PollState }>,
): Promise<{ snapshot: Snapshot; failed: boolean; poll?: PollState }> {
  const missing = snapshot.events.filter(event => event.localDate >= from && event.localDate <= through &&
    snapshot.manifest.legacySources[logicalHash(event.id)] === 'missing')
    .sort((a, b) => (snapshot.manifest.legacyAttempts[logicalHash(a.id)] ?? '').localeCompare(snapshot.manifest.legacyAttempts[logicalHash(b.id)] ?? ''))
  if (!missing.length) return { snapshot, failed: false, poll }
  const day = missing[0].localDate
  const selected = missing.filter(event => event.localDate === day).slice(0, 12)
  const selectedIds = new Set(selected.map(event => event.id))
  const captured = new Set<string>()
  const captures: Capture[] = []
  let failed = false
  const notes: Snapshot['manifest']['legacySources'] = {}

  function retain(records: Capture[]): void {
    for (const capture of records) {
      const events = capture.events.filter(event => selectedIds.has(event.id)).map(event => selected.find(old => old.id === event.id)!)
      if (!events.length) continue
      events.forEach(event => captured.add(event.id))
      captures.push({ ...capture, events, kind: 'later-recovery' })
    }
  }

  const period = { kind: 'date' as const, from: day, to: day }
  if (selected.some(event => ['commit', 'pr_opened', 'pr_merged', 'issue_opened'].includes(event.type))) {
    const result = await search(client, period, new KnownEvents(snapshot.events, snapshot.manifest.collector.exclusions))
    retain(result.captures)
    failed ||= result.failed
  }
  const feedEligible = Date.parse(day + 'T23:59:59Z') >= now - 30 * 86400000
  const feedNeeded = selected.some(event => !captured.has(event.id) && event.sourceRefs.some(ref => ref.source !== 'rest-search' && /^\d+$/.test(ref.id)))
  const feedDeferred = feedEligible && feedNeeded && (Math.max(client.pollUntil, poll?.nextPollAt ?? 0) > now || client.retryAt > now)
  if (feedEligible && feedNeeded && !feedDeferred) {
    const known = new KnownEvents(snapshot.events, snapshot.manifest.collector.exclusions)
    for (const event of snapshot.events.filter(event => event.type === 'push')) {
      event.sourceRefs.filter(ref => ref.source === 'rest-events').forEach(ref => known.completedPushes.add(ref.id))
    }
    const result = await feed(client, period, poll, now, known)
    retain(result.captures)
    failed ||= result.failed
    poll = result.state
  }

  // Group resources, including PR opening and merge, across eligible legacy dates.
  const groups = new Map<string, TimelineEvent[]>()
  for (const event of selected.filter(event => !captured.has(event.id))) {
    const path = pathFor(event)
    if (!path) {
      if (!failed && !feedDeferred) notes[logicalHash(event.id)] = 'unavailable'
      continue
    }
    const key = event.repository.name.toLowerCase() + path
    groups.set(key, missing.filter(other => !captured.has(other.id) && other.repository.id === event.repository.id &&
      other.repository.name.toLowerCase() === event.repository.name.toLowerCase() && pathFor(other) === path))
  }
  for (const events of groups.values()) {
    if (client.retryAt > now || client.publicRetryAt > now) { failed = true; break }
    const first = events[0]
    try {
      const repository = await publicRepository(client, first.repository)
      const path = '/repos/' + repository.name + pathFor(first)
      const { record, capturedAt } = await client.observeDetail(path, true)
      if (record.private === true || record.visibility === 'private' || record.visibility === 'internal' || !events.every(event => matches(event, record))) throw new WithheldResource()
      const repositoryObservation = await client.observeDetail('/repos/' + first.repository.name, true)
      // The public anonymous response is a later observation of the resource, with
      // the date of each associated historical action kept separately.
      for (const day of new Set(events.map(event => event.localDate))) {
        const associated = events.filter(event => event.localDate === day)
        captures.push({
          source: first.sourceRefs[0].source, identity: path, day, capturedAt, kind: 'later-recovery',
          record, events: associated,
        }, {
          source: first.sourceRefs[0].source, identity: '/repos/' + first.repository.name, day, kind: 'later-recovery',
          ...repositoryObservation, events: associated,
        })
      }
    } catch (error) {
      if (confirmedUnavailable(error)) {
        if (!failed) events.forEach(event => { notes[logicalHash(event.id)] = 'unavailable' })
      } else failed = true
    }
  }
  // Explicitly retain source-date metadata, even when an accepted legacy row
  // was acquired through a different source window.
  snapshot = store.update({
    captures, legacySources: notes,
    legacyAttempts: Object.fromEntries(selected.map(event => [logicalHash(event.id), new Date(now).toISOString()])),
    successful: captures.length > 0,
  })
  return { snapshot, failed, poll }
}
