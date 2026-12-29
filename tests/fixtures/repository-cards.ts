import type { TimelineEvent } from '../../src/timeline/events'

import { action, observation, project } from './context-activity'
import { contextStores, read } from './context-store'

const temporaryStore = contextStores()
type Update = Parameters<ReturnType<typeof temporaryStore>['store']['update']>[0]
type Repository = TimelineEvent['repository']
export type Cards = Record<string, unknown>[]

// The public repositories after one action in each of them, from the newest to the oldest.
export function cards(repositories: Repository[], update: Update = {}): Cards {
  const { store, target } = temporaryStore()
  const events = repositories.map((repository, index) => {
    const time = new Date(Date.parse('2026-11-30T18:00:00Z') - index * 60_000)
    const event = action('issue_opened', { number: index + 1 }, repository)
    return { ...event, timestamp: time.toISOString() }
  })
  store.update({ events, ...update })
  store.prepare(target)
  return (read(target, 'repositories.json') as { repositories: Cards }).repositories
}

export function observed(record: Record<string, unknown>): Cards[number] {
  return cards([project], { captures: [observation(record)] })[0]
}
