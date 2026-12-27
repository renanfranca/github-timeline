import { compareText, type TimelineEvent } from '../../../src/timeline/events'
import { repositoryHash } from '../context'
import { logicalHash } from '../known-events'
import type { Capture } from './source-store'
import type { Snapshot, StorageManifest, Update } from './snapshot-storage'

export type ContextTransition = {
  previous: Snapshot
  update: Update
  captures: Capture[]
  active: TimelineEvent[]
  accepted: (event: TimelineEvent) => TimelineEvent | undefined
}

function migrateReconciledKeys(
  previousEvents: TimelineEvent[],
  accepted: ContextTransition['accepted'],
  pending: Set<string>,
  unavailable: Record<string, string>,
): void {
  for (const event of previousEvents) {
    const current = accepted(event)
    if (!current || current.id === event.id) continue
    const [from, to] = [logicalHash(event.id), logicalHash(current.id)]
    if (pending.delete(from)) pending.add(to)
    if (unavailable[from] !== undefined) {
      unavailable[to] ??= unavailable[from]
      delete unavailable[from]
    }
  }
}

function settlePendingEvents(
  pending: Set<string>,
  unavailable: Record<string, string>,
  captures: Capture[],
  active: TimelineEvent[],
): void {
  for (const capture of captures) capture.events.forEach(event => pending.delete(logicalHash(event.id)))
  const activeKeys = new Set(active.map(event => logicalHash(event.id)))
  for (const key of [...pending]) {
    if (unavailable[key] !== undefined || !activeKeys.has(key)) pending.delete(key)
  }
}

function updatePendingRepositories(
  pendingRepositories: Set<string>,
  contextUpdate: Update['context'],
  active: TimelineEvent[],
): void {
  for (const key of contextUpdate?.pendingRepositories ?? []) pendingRepositories.add(key)
  for (const key of contextUpdate?.settledRepositories ?? []) pendingRepositories.delete(key)
  const activeRepositories = new Set(active.map(event => repositoryHash(event.repository)))
  for (const key of [...pendingRepositories]) {
    if (!activeRepositories.has(key)) pendingRepositories.delete(key)
  }
}

function sortedRecord<T>(record: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => compareText(a, b)))
}

// Context outcomes follow logical IDs; a capture or an
// unavailable outcome settles a pending event.
export function nextContext(input: ContextTransition): StorageManifest['context'] {
  const { previous, update, captures, active, accepted } = input
  const old = previous.manifest.context
  if (!old && !update.context) return undefined
  const pending = new Set(old?.pending ?? [])
  const unavailable = { ...old?.unavailable }
  const repositories = { ...old?.repositories }
  const pendingRepositories = new Set(old?.pendingRepositories ?? [])
  migrateReconciledKeys(previous.events, accepted, pending, unavailable)
  for (const key of update.context?.pending ?? []) pending.add(key)
  for (const [key, timestamp] of Object.entries(update.context?.unavailable ?? {})) unavailable[key] ??= timestamp
  Object.assign(repositories, update.context?.repositories)
  settlePendingEvents(pending, unavailable, captures, active)
  updatePendingRepositories(pendingRepositories, update.context, active)
  return {
    pending: [...pending].sort(),
    unavailable: sortedRecord(unavailable),
    repositories: sortedRecord(repositories),
    ...(pendingRepositories.size ? { pendingRepositories: [...pendingRepositories].sort() } : {}),
  }
}
