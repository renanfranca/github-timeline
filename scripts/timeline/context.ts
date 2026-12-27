import { compareText, subjectId, type TimelineEvent } from '../../src/timeline/events'
import { localDate } from '../../src/timeline/calendar'
import type { Capture } from './adapters/source-store'
import type { Snapshot, SnapshotStore } from './adapters/snapshot-store'
import type { GitHubRest } from './adapters/github-rest'
import { logicalHash } from './known-events'
import { confirmedUnavailable, explicitlyPrivate, WithheldResource } from './visibility'
import { ContextIndex } from './context-index'
import {
  publicRepositoryRecord, repositoryHash, repositoryKey, resourceGroup, resourcePath, resourceRecord,
} from './context-records'

export type { ContextState } from './context-records'
export {
  detailTypes, publicRepositoryRecord, repositoryHash, repositoryKey, resourceGroup, resourcePath, resourceRecord, truncate,
} from './context-records'
export { ContextIndex } from './context-index'

export type ContextSummary = {
  captured: number
  unavailable: number
  notAuthored: number
  pending: number
  repositories: { refreshed: number; unavailable: number; pending: number }
}

type Repository = TimelineEvent['repository']
type Outcome = 'captured' | 'not-authored' | 'unavailable' | 'pending'
type RepoOutcome = 'refreshed' | 'unavailable' | 'pending'
type RepoWork = { repository: Repository; groups: TimelineEvent[][] }

export type CaptureContextOptions = {
  events: TimelineEvent[]
  repositories: Repository[]
  recordPending: boolean
  now: number
}

export function summaryLine(summary: ContextSummary): string {
  const { captured, unavailable, notAuthored, pending, repositories } = summary
  return `Context: ${captured} captured, ${unavailable} unavailable, ${notAuthored} not authored by the subject, ${pending} pending; ` +
    `repositories: ${repositories.refreshed} refreshed, ${repositories.unavailable} unavailable, ${repositories.pending} pending.`
}

function planCaptureWork(options: CaptureContextOptions, index: ContextIndex) {
  const outcomes = new Map<string, Outcome>()
  const groups = new Map<string, TimelineEvent[]>()
  for (const event of options.events) {
    const group = resourceGroup(event)
    if (!group || outcomes.has(event.id) || index.settled(event)) continue
    outcomes.set(event.id, 'pending')
    groups.set(group, [...(groups.get(group) ?? []), event])
  }
  const repositories = new Map<string, RepoWork>()
  const entry = (repository: Repository) => {
    const key = repositoryKey(repository)
    const item = repositories.get(key) ?? { repository, groups: [] }
    repositories.set(key, item)
    return item
  }
  for (const repository of options.repositories) entry(repository)
  const orderedGroups = [...groups.values()].sort((a, b) => compareText(resourceGroup(a[0])!, resourceGroup(b[0])!))
  for (const events of orderedGroups) entry(events[0].repository).groups.push(events)
  return { outcomes, repositories }
}

class ContextCapturer {
  private readonly outcomes: Map<string, Outcome>
  private readonly repositories: Map<string, RepoWork>
  private readonly repositoryOutcomes = new Map<string, RepoOutcome>()
  private readonly stamp: string

  constructor(
    private readonly store: SnapshotStore,
    private snapshot: Snapshot,
    private readonly client: GitHubRest,
    private readonly options: CaptureContextOptions,
  ) {
    const plan = planCaptureWork(options, new ContextIndex(snapshot.sources, snapshot.manifest.context))
    this.outcomes = plan.outcomes
    this.repositories = plan.repositories
    this.stamp = new Date(options.now).toISOString()
  }

  async run(): Promise<{ snapshot: Snapshot; summary: ContextSummary }> {
    for (const [key, item] of [...this.repositories].sort(([a], [b]) => compareText(a, b))) {
      if (this.limited()) break
      const fullName = await this.verifyPublicRepository(key, item)
      if (!fullName) continue
      for (const events of item.groups) {
        if (this.limited()) break
        await this.captureEventGroup(fullName, events)
      }
    }
    this.recordPendingWork()
    return { snapshot: this.snapshot, summary: this.summarize() }
  }

  private limited(): boolean {
    return this.client.retryAt > this.options.now || this.client.publicRetryAt > this.options.now
  }

  private persist(update: Parameters<SnapshotStore['update']>[0]): void {
    this.snapshot = this.store.update(update)
  }

  // Only a repository already recorded as pending needs clearing, so manifests without one keep their bytes.
  private settledRepository(repository: Repository) {
    const hash = repositoryHash(repository)
    return this.snapshot.manifest.context?.pendingRepositories?.includes(hash) ? { context: { settledRepositories: [hash] } } : {}
  }

  private markUnavailable(events: TimelineEvent[]): void {
    events.forEach(event => this.outcomes.set(event.id, 'unavailable'))
    this.persist({ context: { unavailable: Object.fromEntries(events.map(event => [logicalHash(event.id), this.stamp])) }, successful: false })
  }

  private async verifyPublicRepository(key: string, item: RepoWork): Promise<string | undefined> {
    const { repository } = item
    try {
      const { record, capturedAt } = await this.client.observeDetail('/repos/' + repository.name, true)
      if (explicitlyPrivate(record) || !publicRepositoryRecord(record) || (repository.id !== undefined && record.id !== repository.id)) {
        throw new WithheldResource()
      }
      const source = this.options.events.find(event => repositoryKey(event.repository) === key)?.sourceRefs[0].source ??
        this.snapshot.events.find(event => repositoryKey(event.repository) === key)?.sourceRefs[0].source ?? 'rest-search'
      this.persist({
        captures: [{ source, identity: '/repos/' + repository.name, day: localDate(capturedAt), capturedAt, kind: 'detail', events: [], record }],
        ...this.settledRepository(repository),
        successful: true,
      })
      this.repositoryOutcomes.set(key, 'refreshed')
      return String(record.full_name)
    } catch (error) {
      if (confirmedUnavailable(error)) {
        this.repositoryOutcomes.set(key, 'unavailable')
        this.persist({ context: { repositories: { [repositoryHash(repository)]: this.stamp }, ...this.settledRepository(repository).context }, successful: false })
        for (const events of item.groups) this.markUnavailable(events)
      } else {
        this.repositoryOutcomes.set(key, 'pending')
      }
      return undefined
    }
  }

  private async captureEventGroup(fullName: string, events: TimelineEvent[]): Promise<void> {
    try {
      const identity = '/repos/' + fullName + resourcePath(events[0])!
      const { record, capturedAt } = await this.client.observeDetail(identity, false)
      if (explicitlyPrivate(record) || !events.every(event => resourceRecord(event, record))) throw new WithheldResource()
      const captures: Capture[] = [...new Set(events.map(event => event.localDate))].sort().map(day => {
        const associated = events.filter(event => event.localDate === day)
        return { source: associated[0].sourceRefs[0].source, identity, day, capturedAt, kind: 'detail', events: associated, record }
      })
      this.persist({ captures, successful: true })
      for (const event of events) {
        this.outcomes.set(event.id, event.type === 'commit' || resourceRecord(event, record)?.authorId === subjectId ? 'captured' : 'not-authored')
      }
    } catch (error) {
      if (confirmedUnavailable(error)) this.markUnavailable(events)
    }
  }

  private recordPendingWork(): void {
    const pending = this.options.events.filter(event => this.outcomes.get(event.id) === 'pending')
    const pendingRepositories = [...this.repositories]
      .filter(([key]) => (this.repositoryOutcomes.get(key) ?? 'pending') === 'pending')
      .map(([, item]) => repositoryHash(item.repository))
    if (this.options.recordPending && (pending.length || pendingRepositories.length)) {
      this.persist({ context: { pending: pending.map(event => logicalHash(event.id)), pendingRepositories }, successful: false })
    }
  }

  private summarize(): ContextSummary {
    const count = (outcome: Outcome) => [...this.outcomes.values()].filter(value => value === outcome).length
    const repoCount = (outcome: RepoOutcome) => [...this.repositories.keys()]
      .filter(key => (this.repositoryOutcomes.get(key) ?? 'pending') === outcome).length
    return {
      captured: count('captured'), unavailable: count('unavailable'), notAuthored: count('not-authored'), pending: count('pending'),
      repositories: { refreshed: repoCount('refreshed'), unavailable: repoCount('unavailable'), pending: repoCount('pending') },
    }
  }
}

// Captures missing event detail and repository metadata. Repositories are always
// checked anonymously first; event detail is requested with the configured
// credentials only inside a repository confirmed public in this run.
export async function captureContext(
  store: SnapshotStore, snapshot: Snapshot, client: GitHubRest, options: CaptureContextOptions,
): Promise<{ snapshot: Snapshot; summary: ContextSummary }> {
  return new ContextCapturer(store, snapshot, client, options).run()
}

export async function backfillContext(store: SnapshotStore, client: GitHubRest, period: { from: string; to: string } | undefined, now: number) {
  const snapshot = store.recover()
  const index = new ContextIndex(snapshot.sources, snapshot.manifest.context)
  const events = snapshot.events.filter(event => !period || (event.localDate >= period.from && event.localDate <= period.to))
  const observations = index.repositoryObservations()
  const known = (repository: Repository) => observations.some(({ record }) => repository.id !== undefined
    ? record.id === repository.id : String(record.full_name).toLowerCase() === repository.name.toLowerCase())
  const repositories = new Map<string, Repository>()
  for (const event of events) {
    const marked = snapshot.manifest.context?.repositories[repositoryHash(event.repository)] !== undefined
    if (!known(event.repository) && !marked) repositories.set(repositoryKey(event.repository), event.repository)
  }
  const result = await captureContext(store, snapshot, client, { events, repositories: [...repositories.values()], recordPending: false, now })
  const { pending, repositories: repos } = result.summary
  return { ...result, exitCode: pending || repos.pending ? 2 : 0 }
}
