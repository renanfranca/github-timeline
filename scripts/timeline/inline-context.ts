import type { Snapshot, SnapshotStore } from './adapters/snapshot-store'
import type { GitHubRest } from './adapters/github-rest'
import { captureContext, type CaptureContextOptions } from './context-capture'
import type { DayRange } from './day-progress'
import { logicalHash } from './known-events'
import { repositoryHash, repositoryKey } from './repository-identity'

type Consultation = {
  now: number
  initialIds: ReadonlySet<string>
  consulted: ReadonlySet<DayRange>
}

function contextScope(
  { events, manifest: { context } }: Snapshot,
  { initialIds, consulted }: Consultation,
): Pick<CaptureContextOptions, 'events' | 'repositories'> {
  const pending = new Set(context?.pending)
  const pendingRepositories = new Set(context?.pendingRepositories)
  const active = events.filter(
    ({ localDate: day, repository }) =>
      [...consulted].some((range) => day >= range.from && day <= range.to) ||
      pendingRepositories.has(repositoryHash(repository)),
  )
  const repositories = new Map(
    active.map(({ repository }) => [repositoryKey(repository), repository]),
  )
  return {
    events: events.filter(
      ({ id }) => !initialIds.has(id) || pending.has(logicalHash(id)),
    ),
    repositories: [...repositories.values()],
  }
}

// Context capture never changes the synchronization outcome or blocks publication:
// what fails here stays pending for a later synchronization or the backfill command.
export async function captureInlineContext(
  store: SnapshotStore,
  snapshot: Snapshot,
  client: GitHubRest,
  consultation: Consultation,
): Promise<Awaited<ReturnType<typeof captureContext>> | undefined> {
  const scope = contextScope(snapshot, consultation)
  const options = { ...scope, recordPending: true, now: consultation.now }
  return captureContext(store, snapshot, client, options).catch(() => undefined)
}
