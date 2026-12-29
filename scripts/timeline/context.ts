import type { GitHubRest } from './adapters/github-rest'
import type { SnapshotStore } from './adapters/snapshot-store'
import { captureContext, type CapturedContext } from './context-capture'
import { ContextIndex } from './context-index'
import type { DayRange } from './day-progress'
import { repositoryKey } from './repository-identity'

// Fills the context that earlier synchronizations did not capture. The exit code
// tells whether another run is needed.
export async function backfillContext(
  store: SnapshotStore,
  client: GitHubRest,
  period: DayRange | undefined,
  now: number,
): Promise<CapturedContext & { exitCode: number }> {
  const snapshot = store.recover()
  const index = new ContextIndex(snapshot.sources, snapshot.manifest.context)
  const events = snapshot.events.filter(
    ({ localDate: day }) => !period || (day >= period.from && day <= period.to),
  )
  const unknown = events
    .map((event) => event.repository)
    .filter((item) => !index.latestObservation(item) && !index.unavailableSince(item))
  const repositories = [
    ...new Map(unknown.map((item) => [repositoryKey(item), item])).values(),
  ]
  const options = { events, repositories, recordPending: false, now }
  const result = await captureContext(store, snapshot, client, options)
  const { pending, repositories: checked } = result.summary
  return { ...result, exitCode: pending || checked.pending ? 2 : 0 }
}
