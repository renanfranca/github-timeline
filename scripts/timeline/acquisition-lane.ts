import { utcBounds } from '../../src/timeline/calendar'

import { acquireEventsWindow } from './acquire-events'
import { acquireSearch } from './acquire-search'
import type { Bounds, PolledAcquisition, PollState, RestSource } from './acquisition'
import type { GitHubRest } from './adapters/github-rest'
import type { Snapshot } from './adapters/snapshot-store'
import type { StoredCapture } from './adapters/source-store'
import type { DayRange } from './day-progress'
import { KnownEvents } from './known-events'
import { isSubjectAccount } from './subject-account'

type Lane = {
  source: RestSource
  ranges: DayRange[]
  bounds?: Bounds
}
type Progress = { now: number; poll: PollState | undefined }

function isCompletedPush({ source, kind, record, retryable }: StoredCapture): boolean {
  const push = kind === 'original' && record.type === 'PushEvent'
  return source === 'rest-events' && push && !retryable
}

function knownFor({ events, manifest, sources }: Snapshot): KnownEvents {
  const known = new KnownEvents(events, manifest.collector.exclusions)
  for (const { identity } of sources.filter(isCompletedPush)) {
    known.completedPushes.add(identity)
  }
  return known
}

async function acquired(
  client: GitHubRest,
  { source, ranges, bounds: selected }: Lane,
  known: KnownEvents,
  { now, poll }: Progress,
): Promise<PolledAcquisition | undefined> {
  const range = { from: ranges[0].from, to: ranges[ranges.length - 1].to }
  const bounds = selected ?? utcBounds(range)
  if (!(await isSubjectAccount(client))) return undefined
  if (source === 'rest-search') {
    return { ...(await acquireSearch(client, range, known, bounds)), state: poll }
  }
  const options = { previous: poll, now, known, bounds, ranges }
  return acquireEventsWindow(client, range, options)
}

export async function acquireLane(
  client: GitHubRest,
  lane: Lane,
  snapshot: Snapshot,
  progress: Progress,
): Promise<PolledAcquisition> {
  const known = knownFor(snapshot)
  const result = await acquired(client, lane, known, progress).catch(() => undefined)
  if (result) return result
  const { source, ranges } = lane
  const reasons = ['identity-or-acquisition-failed']
  const coverage = ranges.map((range) => ({
    source,
    ...range,
    status: 'deferred' as const,
    reasons,
  }))
  const nothing = { events: [], captures: [], settled: [], failed: true }
  return { ...nothing, coverage, state: progress.poll }
}
