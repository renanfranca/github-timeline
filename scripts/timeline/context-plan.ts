import { compareText, type TimelineEvent } from '../../src/timeline/events'

import type { Snapshot } from './adapters/snapshot-store'
import { ContextIndex } from './context-index'
import { repositoryKey, type Repository } from './repository-identity'

export type CaptureContextOptions = {
  events: TimelineEvent[]
  repositories: Repository[]
  recordPending: boolean
  now: number
}
export type RepositoryWork = {
  key: string
  repository: Repository
  groups: TimelineEvent[][]
}

function missingGroups(
  events: TimelineEvent[],
  { sources, manifest }: Snapshot,
): TimelineEvent[][] {
  const index = new ContextIndex(sources, manifest.context)
  const groups = new Map<string, TimelineEvent[]>()
  for (const event of events) {
    const group = index.missingResource(event)
    if (group) groups.set(group, [...(groups.get(group) ?? []), event])
  }
  return [...groups]
    .sort(([first], [second]) => compareText(first, second))
    .map(([, group]) => group)
}

// Orders the work so that an interrupted run continues where it stopped.
export function planCapture(
  options: CaptureContextOptions,
  snapshot: Snapshot,
): RepositoryWork[] {
  const works = new Map<string, RepositoryWork>()
  const workOf = (repository: Repository): RepositoryWork => {
    const key = repositoryKey(repository)
    const work = works.get(key) ?? { key, repository, groups: [] }
    works.set(key, work)
    return work
  }
  options.repositories.forEach(workOf)
  for (const group of missingGroups(options.events, snapshot)) {
    workOf(group[0].repository).groups.push(group)
  }
  return [...works.values()].sort((first, second) => compareText(first.key, second.key))
}
