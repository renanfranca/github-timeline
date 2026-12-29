import type { TimelineEvent } from '../../src/timeline/events'

import type { Update } from './adapters/snapshot-store'
import type { RepositoryWork } from './context-plan'
import { logicalHash } from './known-events'
import { repositoryHash } from './repository-identity'

type Outcome = 'captured' | 'not-authored' | 'unavailable' | 'pending'
type RepositoryOutcome = 'refreshed' | 'unavailable' | 'pending'
export type ContextSummary = {
  captured: number
  unavailable: number
  notAuthored: number
  pending: number
  repositories: { refreshed: number; unavailable: number; pending: number }
}

function count<T>(outcomes: Map<string, T>, outcome: T): number {
  return [...outcomes.values()].filter((item) => item === outcome).length
}

// What became of each planned event and repository; work not done stays pending.
export class ContextOutcomes {
  private readonly events: Map<string, Outcome>
  private readonly repositories: Map<string, RepositoryOutcome>

  constructor(private readonly works: RepositoryWork[]) {
    const events = works.flatMap((work) => work.groups.flat())
    this.events = new Map(events.map((event) => [event.id, 'pending']))
    this.repositories = new Map(works.map(({ key }) => [key, 'pending']))
  }

  settle(events: TimelineEvent[], outcome: Outcome): void {
    events.forEach((event) => this.events.set(event.id, outcome))
  }

  settleRepository({ key }: RepositoryWork, outcome: RepositoryOutcome): void {
    this.repositories.set(key, outcome)
  }

  pending(): Update['context'] {
    const pending = [...this.events]
      .filter(([, outcome]) => outcome === 'pending')
      .map(([id]) => logicalHash(id))
    const pendingRepositories = this.works
      .filter(({ key }) => this.repositories.get(key) === 'pending')
      .map(({ repository }) => repositoryHash(repository))
    return pending.length || pendingRepositories.length
      ? { pending, pendingRepositories }
      : undefined
  }

  summary(): ContextSummary {
    const { events, repositories } = this
    return {
      captured: count(events, 'captured'),
      unavailable: count(events, 'unavailable'),
      notAuthored: count(events, 'not-authored'),
      pending: count(events, 'pending'),
      repositories: {
        refreshed: count(repositories, 'refreshed'),
        unavailable: count(repositories, 'unavailable'),
        pending: count(repositories, 'pending'),
      },
    }
  }
}

export function summaryLine(summary: ContextSummary): string {
  const { captured, unavailable, notAuthored, pending, repositories } = summary
  return (
    `Context: ${captured} captured, ${unavailable} unavailable, ` +
    `${notAuthored} not authored by the subject, ${pending} pending; ` +
    `repositories: ${repositories.refreshed} refreshed, ` +
    `${repositories.unavailable} unavailable, ${repositories.pending} pending.`
  )
}
