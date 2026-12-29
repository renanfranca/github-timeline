import { compareText, type TimelineEvent } from '../../../src/timeline/events'
import { logicalHash } from '../known-events'
import { repositoryHash } from '../repository-identity'

import type { ContextUpdate, Snapshot, StorageManifest, Update } from './snapshot-schema'
import type { Capture } from './source-store'

export type ContextTransition = {
  previous: Snapshot
  update: Update
  captures: Capture[]
  active: TimelineEvent[]
  accepted: (event: TimelineEvent) => TimelineEvent | undefined
}
type Dates = Record<string, string>

function sortedRecord(record: Dates): Dates {
  const ordered = Object.entries(record).sort(([a], [b]) => compareText(a, b))
  return Object.fromEntries(ordered)
}

const keyOf = (event: TimelineEvent): string => logicalHash(event.id)

// Context outcomes follow logical IDs; a capture or an
// unavailable outcome settles a pending event.
class EventOutcomes {
  readonly pending: Set<string>
  readonly unavailable: Dates

  constructor(old: StorageManifest['context']) {
    this.pending = new Set(old?.pending)
    this.unavailable = { ...old?.unavailable }
  }

  follow(events: TimelineEvent[], accepted: ContextTransition['accepted']): void {
    for (const event of events) {
      const current = accepted(event)
      if (current && current.id !== event.id) this.move(keyOf(event), keyOf(current))
    }
  }

  private move(from: string, to: string): void {
    const { pending, unavailable } = this
    if (pending.delete(from)) pending.add(to)
    if (!(from in unavailable)) return
    unavailable[to] ??= unavailable[from]
    delete unavailable[from]
  }

  add({ pending, unavailable }: ContextUpdate): void {
    pending?.forEach((key) => this.pending.add(key))
    Object.assign(this.unavailable, { ...unavailable, ...this.unavailable })
  }

  settle(captures: Capture[], active: TimelineEvent[]): void {
    const captured = captures.flatMap((capture) => capture.events.map(keyOf))
    const activeKeys = new Set(active.map(keyOf))
    for (const key of captured) this.pending.delete(key)
    for (const key of this.pending) {
      if (key in this.unavailable || !activeKeys.has(key)) this.pending.delete(key)
    }
  }
}

function pendingRepositories(
  old: StorageManifest['context'],
  update: ContextUpdate,
  active: TimelineEvent[],
): string[] {
  const pending = new Set(old?.pendingRepositories)
  update.pendingRepositories?.forEach((key) => pending.add(key))
  update.settledRepositories?.forEach((key) => pending.delete(key))
  const places = new Set(active.map((event) => repositoryHash(event.repository)))
  return [...pending].filter((key) => places.has(key)).sort()
}

export function nextContext(transition: ContextTransition): StorageManifest['context'] {
  const { previous, update, captures, active, accepted } = transition
  const old = previous.manifest.context
  if (!old && !update.context) return undefined
  const added = { ...update.context }
  const outcomes = new EventOutcomes(old)
  outcomes.follow(previous.events, accepted)
  outcomes.add(added)
  outcomes.settle(captures, active)
  const repositories = pendingRepositories(old, added, active)
  return {
    pending: [...outcomes.pending].sort(),
    unavailable: sortedRecord(outcomes.unavailable),
    repositories: sortedRecord({ ...old?.repositories, ...added.repositories }),
    ...(repositories.length ? { pendingRepositories: repositories } : {}),
  }
}
