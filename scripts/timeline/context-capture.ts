import { localDate } from '../../src/timeline/calendar'
import type { Source, TimelineEvent } from '../../src/timeline/events'

import type { GitHubRest } from './adapters/github-rest'
import type { JsonObject } from './adapters/json-values'
import type { Snapshot, SnapshotStore, Update } from './adapters/snapshot-store'
import {
  planCapture,
  type CaptureContextOptions,
  type RepositoryWork,
} from './context-plan'
import { resourcePath, resourceRecord, writtenBySubject } from './context-records'
import { ContextOutcomes, type ContextSummary } from './context-outcomes'
import { logicalHash } from './known-events'
import {
  isPublicRepository,
  repositoryHash,
  repositoryKey,
  type PublicRepository,
  type Repository,
} from './repository-identity'
import { confirmedUnavailable, explicitlyPrivate, WithheldResource } from './visibility'

export type { CaptureContextOptions } from './context-plan'
export type CapturedContext = { snapshot: Snapshot; summary: ContextSummary }

const sourceOf = (event: TimelineEvent): Source => event.sourceRefs[0].source

class ContextCapturer {
  private readonly works: RepositoryWork[]
  private readonly outcomes: ContextOutcomes
  private readonly stamp: string

  constructor(
    private readonly store: SnapshotStore,
    private snapshot: Snapshot,
    private readonly client: GitHubRest,
    private readonly options: CaptureContextOptions,
  ) {
    this.works = planCapture(options, snapshot)
    this.outcomes = new ContextOutcomes(this.works)
    this.stamp = new Date(options.now).toISOString()
  }

  async run(): Promise<CapturedContext> {
    for (const work of this.works) {
      if (this.limited()) break
      await this.captureRepository(work)
    }
    const pending = this.outcomes.pending()
    if (this.options.recordPending && pending) {
      this.persist({ context: pending, successful: false })
    }
    return { snapshot: this.snapshot, summary: this.outcomes.summary() }
  }

  private limited(): boolean {
    const { retryAt, publicRetryAt } = this.client
    return Math.max(retryAt, publicRetryAt) > this.options.now
  }

  private persist(update: Update): void {
    this.snapshot = this.store.update(update)
  }

  private async captureRepository(work: RepositoryWork): Promise<void> {
    const fullName = await this.refreshRepository(work)
    if (!fullName) return
    for (const events of work.groups) {
      if (this.limited()) break
      await this.captureResource(fullName, events)
    }
  }

  private async refreshRepository(work: RepositoryWork): Promise<string | undefined> {
    try {
      const { key, repository } = work
      const identity = '/repos/' + repository.name
      const { record, capturedAt } = await this.client.observeDetail(identity, true)
      if (!isExpected(repository, record)) throw new WithheldResource()
      const day = localDate(capturedAt)
      const details = { identity, day, capturedAt, kind: 'detail' as const, record }
      this.persist({
        captures: [{ source: this.sourceOfRepository(key), events: [], ...details }],
        context: this.settlement(repository),
      })
      this.outcomes.settleRepository(work, 'refreshed')
      return record.full_name
    } catch (error) {
      if (confirmedUnavailable(error)) this.withholdRepository(work)
      return undefined
    }
  }

  private sourceOfRepository(key: string): Source {
    const events = [...this.options.events, ...this.snapshot.events]
    return sourceOf(events.find((event) => repositoryKey(event.repository) === key)!)
  }

  // Only a repository already recorded as pending needs clearing, so manifests
  // without one keep their bytes.
  private settlement(repository: Repository): Update['context'] {
    const hash = repositoryHash(repository)
    const pending = this.snapshot.manifest.context?.pendingRepositories
    return pending?.includes(hash) ? { settledRepositories: [hash] } : undefined
  }

  private withholdRepository(work: RepositoryWork): void {
    const hash = repositoryHash(work.repository)
    this.outcomes.settleRepository(work, 'unavailable')
    this.withhold(work.groups.flat(), {
      repositories: { [hash]: this.stamp },
      settledRepositories: [hash],
    })
  }

  private withhold(events: TimelineEvent[], context: Update['context'] = {}): void {
    this.outcomes.settle(events, 'unavailable')
    const marks = events.map((event) => [logicalHash(event.id), this.stamp])
    const unavailable = Object.fromEntries(marks) as Record<string, string>
    this.persist({ context: { ...context, unavailable }, successful: false })
  }

  // The events of one resource have the same text, so they share its outcome.
  private async captureResource(
    fullName: string,
    events: TimelineEvent[],
  ): Promise<void> {
    try {
      const identity = '/repos/' + fullName + resourcePath(events[0])
      const { record, capturedAt } = await this.client.observeDetail(identity)
      const found = resourceRecord(events[0], record)
      if (!found || explicitlyPrivate(record)) throw new WithheldResource()
      const details = { identity, capturedAt, kind: 'detail' as const, record }
      const days = [...new Set(events.map((event) => event.localDate))]
      const captures = days.map((day) => {
        const group = events.filter((event) => event.localDate === day)
        return { source: sourceOf(group[0]), day, events: group, ...details }
      })
      this.persist({ captures })
      const outcome = writtenBySubject(events[0], found) ? 'captured' : 'not-authored'
      this.outcomes.settle(events, outcome)
    } catch (error) {
      if (confirmedUnavailable(error)) this.withhold(events)
    }
  }
}

function isExpected(
  repository: Repository,
  record: JsonObject,
): record is PublicRepository {
  const sameNumber = [undefined, record.id].includes(repository.id)
  return sameNumber && isPublicRepository(record) && !explicitlyPrivate(record)
}

// Captures missing event detail and repository metadata. Repositories are always
// checked anonymously first; event detail is requested with the configured
// credentials only inside a repository confirmed public in this run.
export function captureContext(
  store: SnapshotStore,
  snapshot: Snapshot,
  client: GitHubRest,
  options: CaptureContextOptions,
): Promise<CapturedContext> {
  return new ContextCapturer(store, snapshot, client, options).run()
}
