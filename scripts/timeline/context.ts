import { createHash } from 'node:crypto'
import { detailKindOf, detailTextLimit, type Detail, type RepositoryEntry } from '../../src/timeline/dataset'
import { compareText, repositorySchema, subjectId, type TimelineEvent } from '../../src/timeline/events'
import { localDate } from '../../src/timeline/calendar'
import { isSourceObject, parseSourceJson, type Capture, type StoredCapture } from './adapters/source-store'
import type { Snapshot, SnapshotStore } from './adapters/snapshot-store'
import type { GitHubRest } from './adapters/github-rest'
import { logicalHash } from './known-events'
import { confirmedUnavailable, explicitlyPrivate, WithheldResource } from './visibility'

type JsonObject = Record<string, unknown>
type Captures = Pick<StoredCapture, 'identity' | 'capturedAt' | 'digest' | 'record' | 'events'>[]
export type ContextState = {
  pending: string[]
  unavailable: Record<string, string>
  repositories: Record<string, string>
}

export const detailTypes = new Set<TimelineEvent['type']>([
  'pr_opened', 'pr_merged', 'pr_closed', 'pr_reopened', 'issue_opened', 'issue_closed', 'issue_reopened',
  'issue_comment', 'review_comment', 'review', 'commit', 'release',
])

export function resourcePath(event: TimelineEvent): string | undefined {
  switch (event.type) {
    case 'pr_opened': case 'pr_merged': case 'pr_closed': case 'pr_reopened':
      return '/pulls/' + event.resource.number
    case 'issue_opened': case 'issue_closed': case 'issue_reopened':
      return '/issues/' + event.resource.number
    case 'commit': return '/commits/' + event.resource.sha
    case 'review': return '/pulls/' + event.resource.number + '/reviews/' + event.resource.id
    case 'review_comment': return '/pulls/comments/' + event.resource.id
    case 'issue_comment': return '/issues/comments/' + event.resource.id
    case 'release': return '/releases/' + event.resource.id
    default: return undefined
  }
}

export function resourceGroup(event: TimelineEvent): string | undefined {
  const path = resourcePath(event)
  return path && (event.repository.id ?? event.repository.name.toLowerCase()) + path.toLowerCase()
}

export function repositoryKey(repository: TimelineEvent['repository']): string {
  return String(repository.id ?? repository.name.toLowerCase())
}
export const repositoryHash = (repository: TimelineEvent['repository']) =>
  createHash('sha256').update('repository:' + repositoryKey(repository)).digest('hex')

function payloadOf(record: JsonObject): JsonObject | undefined {
  if (isSourceObject(record.payload)) return record.payload
  if (typeof record.payload !== 'string') return undefined
  try {
    const parsed = parseSourceJson(record.payload)
    return isSourceObject(parsed) ? parsed : undefined
  } catch { return undefined }
}

function candidates(record: JsonObject): JsonObject[] {
  const payload = payloadOf(record)
  const values: unknown[] = [record]
  if (payload) values.push(payload.pull_request, payload.issue, payload.comment, payload.review, payload.release, ...(Array.isArray(payload.commits) ? payload.commits : []))
  if (Array.isArray(record.commits)) values.push(...record.commits)
  return values.filter(isSourceObject)
}

type Found = { text: string | null; authorId?: number; path?: string; line?: number }

// Returns the event's resource record held by a source record, when the record
// carries the displayed text field.
export function resourceRecord(event: TimelineEvent, record: JsonObject): Found | undefined {
  const resource = event.resource
  for (const candidate of candidates(record)) {
    const author = isSourceObject(candidate.user) ? candidate.user : isSourceObject(candidate.author) && event.type === 'release' ? candidate.author : undefined
    const authorId = typeof author?.id === 'number' ? author.id : undefined
    if ('sha' in resource) {
      if (typeof candidate.sha !== 'string' || candidate.sha.toLowerCase() !== resource.sha.toLowerCase()) continue
      const commit = isSourceObject(candidate.commit) ? candidate.commit : candidate
      if (typeof commit.message === 'string') return { text: commit.message }
      continue
    }
    if (!('body' in candidate) || candidate.body !== null && typeof candidate.body !== 'string') continue
    if (event.type === 'release' ? !isSourceObject(candidate.author) : !isSourceObject(candidate.user)) continue
    if ('id' in resource) {
      if (String(candidate.id) !== String(resource.id)) continue
    } else if ('number' in resource) {
      if (String(candidate.number) !== String(resource.number)) continue
    } else continue
    const line = event.type === 'review_comment' ? [candidate.line, candidate.original_line].find(value => typeof value === 'number' && Number.isSafeInteger(value) && value > 0) as number | undefined : undefined
    const path = event.type === 'review_comment' && typeof candidate.path === 'string' && candidate.path.trim() ? candidate.path.slice(0, 1000) : undefined
    return { text: candidate.body as string | null, authorId, ...(path ? { path } : {}), ...(line ? { line } : {}) }
  }
  return undefined
}

function eligibleText(event: TimelineEvent, found: Found): boolean {
  if (!found.text || !found.text.trim()) return false
  return event.type === 'commit' || found.authorId === subjectId
}

export function truncate(text: string): { text: string; truncated?: true } {
  const points = Array.from(text)
  return points.length > detailTextLimit ? { text: points.slice(0, detailTextLimit).join(''), truncated: true } : { text }
}

export class ContextIndex {
  private readonly groups = new Map<string, Captures>()

  constructor(private readonly captures: Captures, private readonly state?: ContextState) {
    for (const capture of captures) {
      for (const group of new Set(capture.events.flatMap(event => resourceGroup(event) ?? []))) {
        const list = this.groups.get(group) ?? []
        list.push(capture)
        this.groups.set(group, list)
      }
    }
  }

  records(event: TimelineEvent): { found: Found; capturedAt: string; digest: string }[] {
    const group = resourceGroup(event)
    if (!group) return []
    return (this.groups.get(group) ?? []).flatMap(capture => {
      const found = resourceRecord(event, capture.record)
      return found ? [{ found, capturedAt: capture.capturedAt, digest: capture.digest }] : []
    })
  }

  unavailable(event: TimelineEvent): boolean {
    return this.state?.unavailable[logicalHash(event.id)] !== undefined
  }

  settled(event: TimelineEvent): boolean {
    return !detailTypes.has(event.type) || this.unavailable(event) || this.records(event).length > 0
  }

  // The earliest captured record that satisfies authorship provides the frozen text.
  detail(event: TimelineEvent): Detail | undefined {
    if (!detailTypes.has(event.type)) return undefined
    const selected = this.records(event).filter(item => eligibleText(event, item.found))
      .sort((a, b) => compareText(a.capturedAt, b.capturedAt) || compareText(a.digest, b.digest))[0]
    if (!selected) return undefined
    const { path, line } = selected.found
    return {
      id: event.id, kind: detailKindOf(event.type), ...truncate(selected.found.text!), capturedAt: selected.capturedAt,
      ...(path ? { path } : {}), ...(line ? { line } : {}),
    }
  }

  authored(event: TimelineEvent): boolean {
    return this.records(event).some(item => event.type === 'commit' || item.found.authorId === subjectId)
  }

  repositoryObservations(): { record: JsonObject; capturedAt: string; digest: string }[] {
    return this.captures.filter(capture => /^\/repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(capture.identity) && publicRepositoryRecord(capture.record))
      .map(capture => ({ record: capture.record, capturedAt: capture.capturedAt, digest: capture.digest }))
  }

  repositories(events: TimelineEvent[]): RepositoryEntry[] {
    const byId = new Map<number, Set<string>>()
    const named = new Map<string, Set<string>>()
    for (const event of events) {
      if (event.repository.id !== undefined) {
        const names = byId.get(event.repository.id) ?? new Set<string>()
        names.add(event.repository.name)
        byId.set(event.repository.id, names)
      }
    }
    for (const event of events) {
      if (event.repository.id !== undefined) continue
      const lower = event.repository.name.toLowerCase()
      const owners = [...byId].filter(([, names]) => [...names].some(name => name.toLowerCase() === lower))
      const names = owners.length === 1 ? owners[0][1] : named.get(lower) ?? new Set<string>()
      names.add(event.repository.name)
      if (owners.length !== 1) named.set(lower, names)
    }
    const observations = this.repositoryObservations()
    const groups = [
      ...[...byId].map(([id, names]) => ({ id, names: [...names].sort(compareText) })),
      ...[...named.values()].map(names => ({ id: undefined, names: [...names].sort(compareText) })),
    ]
    return groups.map(({ id, names }): RepositoryEntry => {
      const lowered = names.map(name => name.toLowerCase())
      const latest = observations.filter(({ record }) => id !== undefined ? record.id === id : lowered.includes(String(record.full_name).toLowerCase()))
        .sort((a, b) => compareText(b.capturedAt, a.capturedAt) || compareText(b.digest, a.digest))[0]
      const marked = this.state?.repositories[repositoryHash({ id, name: names[0] })]
      const base = { ...(id !== undefined ? { id } : {}), names }
      if (!latest || marked !== undefined && marked >= latest.capturedAt) return { ...base, unavailable: true }
      const record = latest.record
      const text = (value: unknown, limit: number) => typeof value === 'string' && value.trim() ? value.slice(0, limit) : null
      return {
        ...base,
        fullName: String(record.full_name),
        description: text(record.description, 5000),
        language: text(record.language, 200),
        topics: Array.isArray(record.topics) ? record.topics.filter((topic): topic is string => typeof topic === 'string' && topic.length > 0 && topic.length <= 200).slice(0, 100) : [],
        stars: typeof record.stargazers_count === 'number' && Number.isSafeInteger(record.stargazers_count) && record.stargazers_count >= 0 ? record.stargazers_count : 0,
        collectedAt: latest.capturedAt,
        url: 'https://github.com/' + String(record.full_name),
      }
    }).sort((a, b) => compareText(a.names[0].toLowerCase(), b.names[0].toLowerCase()) || (a.id ?? 0) - (b.id ?? 0))
  }
}

export function publicRepositoryRecord(record: JsonObject): boolean {
  if (typeof record.id !== 'number' || !Number.isSafeInteger(record.id) || record.id <= 0) return false
  if (!repositorySchema.shape.name.safeParse(record.full_name).success) return false
  return record.private === false && (record.visibility === undefined || record.visibility === 'public') &&
    record.html_url === 'https://github.com/' + record.full_name
}

export type ContextSummary = {
  captured: number
  unavailable: number
  notAuthored: number
  pending: number
  repositories: { refreshed: number; unavailable: number; pending: number }
}
type Outcome = 'captured' | 'not-authored' | 'unavailable' | 'pending'
type Repository = TimelineEvent['repository']

export function summaryLine(summary: ContextSummary): string {
  const { captured, unavailable, notAuthored, pending, repositories } = summary
  return `Context: ${captured} captured, ${unavailable} unavailable, ${notAuthored} not authored by the subject, ${pending} pending; ` +
    `repositories: ${repositories.refreshed} refreshed, ${repositories.unavailable} unavailable, ${repositories.pending} pending.`
}

// Captures missing event detail and repository metadata. Repositories are always
// checked anonymously first; event detail is requested with the configured
// credentials only inside a repository confirmed public in this run.
export async function captureContext(
  store: SnapshotStore, snapshot: Snapshot, client: GitHubRest,
  selection: { events: TimelineEvent[]; repositories: Repository[]; recordPending: boolean }, now: number,
): Promise<{ snapshot: Snapshot; summary: ContextSummary }> {
  const index = new ContextIndex(snapshot.sources, snapshot.manifest.context)
  const outcomes = new Map<string, Outcome>()
  const groups = new Map<string, TimelineEvent[]>()
  for (const event of selection.events) {
    const group = resourceGroup(event)
    if (!group || outcomes.has(event.id) || index.settled(event)) continue
    outcomes.set(event.id, 'pending')
    groups.set(group, [...(groups.get(group) ?? []), event])
  }
  const repositories = new Map<string, { repository: Repository; groups: TimelineEvent[][] }>()
  const entry = (repository: Repository) => {
    const key = repositoryKey(repository)
    const item = repositories.get(key) ?? { repository, groups: [] }
    repositories.set(key, item)
    return item
  }
  for (const repository of selection.repositories) entry(repository)
  for (const events of [...groups.values()].sort((a, b) => compareText(resourceGroup(a[0])!, resourceGroup(b[0])!))) entry(events[0].repository).groups.push(events)
  const repositoryOutcomes = new Map<string, 'refreshed' | 'unavailable' | 'pending'>()
  const limited = () => client.retryAt > now || client.publicRetryAt > now
  const stamp = new Date(now).toISOString()
  const persist = (update: Parameters<SnapshotStore['update']>[0]) => { snapshot = store.update(update) }
  // Only a repository already recorded as pending needs clearing, so manifests without one keep their bytes.
  const settledRepository = (repository: Repository) => {
    const hash = repositoryHash(repository)
    return snapshot.manifest.context?.pendingRepositories?.includes(hash) ? { context: { settledRepositories: [hash] } } : {}
  }
  const settle = (events: TimelineEvent[], outcome: Outcome) => events.forEach(event => outcomes.set(event.id, outcome))
  const markUnavailable = (events: TimelineEvent[]) => {
    settle(events, 'unavailable')
    const legacy = Object.fromEntries(events.flatMap(event => snapshot.manifest.legacySources[logicalHash(event.id)] === 'missing' ? [[logicalHash(event.id), 'unavailable' as const]] : []))
    persist({ context: { unavailable: Object.fromEntries(events.map(event => [logicalHash(event.id), stamp])) }, legacySources: legacy, successful: false })
  }

  for (const [key, item] of [...repositories].sort(([a], [b]) => compareText(a, b))) {
    if (limited()) break
    const { repository } = item
    let fullName: string
    try {
      const { record, capturedAt } = await client.observeDetail('/repos/' + repository.name, true)
      if (explicitlyPrivate(record) || !publicRepositoryRecord(record) || repository.id !== undefined && record.id !== repository.id) throw new WithheldResource()
      fullName = String(record.full_name)
      const source = selection.events.find(event => repositoryKey(event.repository) === key)?.sourceRefs[0].source ??
        snapshot.events.find(event => repositoryKey(event.repository) === key)?.sourceRefs[0].source ?? 'rest-search'
      persist({ captures: [{ source, identity: '/repos/' + repository.name, day: localDate(capturedAt), capturedAt, kind: 'detail', events: [], record }], ...settledRepository(repository), successful: true })
      repositoryOutcomes.set(key, 'refreshed')
    } catch (error) {
      if (confirmedUnavailable(error)) {
        repositoryOutcomes.set(key, 'unavailable')
        persist({ context: { repositories: { [repositoryHash(repository)]: stamp }, ...settledRepository(repository).context }, successful: false })
        for (const events of item.groups) markUnavailable(events)
      } else repositoryOutcomes.set(key, 'pending')
      continue
    }
    for (const events of item.groups) {
      if (limited()) break
      const path = resourcePath(events[0])!
      try {
        const identity = '/repos/' + fullName + path
        const { record, capturedAt } = await client.observeDetail(identity, false)
        if (explicitlyPrivate(record) || !events.every(event => resourceRecord(event, record))) throw new WithheldResource()
        const captures: Capture[] = []
        for (const day of [...new Set(events.map(event => event.localDate))].sort()) {
          for (const kind of ['later-recovery', 'detail'] as const) {
            const associated = events.filter(event => event.localDate === day &&
              (snapshot.manifest.legacySources[logicalHash(event.id)] === 'missing') === (kind === 'later-recovery'))
            if (associated.length) captures.push({ source: associated[0].sourceRefs[0].source, identity, day, capturedAt, kind, events: associated, record })
          }
        }
        persist({ captures, successful: true })
        for (const event of events) outcomes.set(event.id, event.type === 'commit' || resourceRecord(event, record)?.authorId === subjectId ? 'captured' : 'not-authored')
      } catch (error) {
        if (confirmedUnavailable(error)) markUnavailable(events)
      }
    }
  }
  const pending = selection.events.filter(event => outcomes.get(event.id) === 'pending')
  const pendingRepositories = [...repositories].filter(([key]) => (repositoryOutcomes.get(key) ?? 'pending') === 'pending').map(([, item]) => repositoryHash(item.repository))
  if (selection.recordPending && (pending.length || pendingRepositories.length)) {
    persist({ context: { pending: pending.map(event => logicalHash(event.id)), pendingRepositories }, successful: false })
  }
  const count = (outcome: Outcome) => [...outcomes.values()].filter(value => value === outcome).length
  const repositoryCount = (outcome: string) => [...repositories.keys()].filter(key => (repositoryOutcomes.get(key) ?? 'pending') === outcome).length
  return {
    snapshot,
    summary: {
      captured: count('captured'), unavailable: count('unavailable'), notAuthored: count('not-authored'), pending: count('pending'),
      repositories: { refreshed: repositoryCount('refreshed'), unavailable: repositoryCount('unavailable'), pending: repositoryCount('pending') },
    },
  }
}

export async function backfillContext(store: SnapshotStore, client: GitHubRest, period: { from: string; to: string } | undefined, now: number) {
  const snapshot = store.recover()
  const index = new ContextIndex(snapshot.sources, snapshot.manifest.context)
  const events = snapshot.events.filter(event => !period || event.localDate >= period.from && event.localDate <= period.to)
  const observations = index.repositoryObservations()
  const known = (repository: Repository) => observations.some(({ record }) => repository.id !== undefined
    ? record.id === repository.id : String(record.full_name).toLowerCase() === repository.name.toLowerCase())
  const repositories = new Map<string, Repository>()
  for (const event of events) {
    const marked = snapshot.manifest.context?.repositories[repositoryHash(event.repository)] !== undefined
    if (!known(event.repository) && !marked) repositories.set(repositoryKey(event.repository), event.repository)
  }
  const result = await captureContext(store, snapshot, client, { events, repositories: [...repositories.values()], recordPending: false }, now)
  const { pending, repositories: repos } = result.summary
  return { ...result, exitCode: pending || repos.pending ? 2 : 0 }
}
