import { detailKindOf, type Detail, type RepositoryEntry } from '../../src/timeline/dataset'
import { compareText, subjectId, type TimelineEvent } from '../../src/timeline/events'
import type { StoredCapture } from './adapters/source-store'
import { logicalHash } from './known-events'
import {
  detailTypes, publicRepositoryRecord, repositoryHash, resourceGroup, resourceRecord, truncate,
  type ContextState, type Found, type JsonObject,
} from './context-records'

export type Captures = Pick<StoredCapture, 'identity' | 'capturedAt' | 'digest' | 'record' | 'events'>[]
export type RepositoryObservation = { record: JsonObject; capturedAt: string; digest: string }

function eligibleText(event: TimelineEvent, found: Found): boolean {
  if (!found.text || !found.text.trim()) return false
  return event.type === 'commit' || found.authorId === subjectId
}

type RepositoryGroup = { id?: number; names: string[] }

function groupRepositories(events: TimelineEvent[]): RepositoryGroup[] {
  const byId = new Map<number, Set<string>>()
  const named = new Map<string, Set<string>>()
  for (const event of events) {
    if (event.repository.id === undefined) continue
    const names = byId.get(event.repository.id) ?? new Set<string>()
    names.add(event.repository.name)
    byId.set(event.repository.id, names)
  }
  for (const event of events) {
    if (event.repository.id !== undefined) continue
    const lower = event.repository.name.toLowerCase()
    const owners = [...byId].filter(([, names]) => [...names].some(name => name.toLowerCase() === lower))
    const names = owners.length === 1 ? owners[0][1] : named.get(lower) ?? new Set<string>()
    names.add(event.repository.name)
    if (owners.length !== 1) named.set(lower, names)
  }
  return [
    ...[...byId].map(([id, names]) => ({ id, names: [...names].sort(compareText) })),
    ...[...named.values()].map(names => ({ id: undefined, names: [...names].sort(compareText) })),
  ]
}

const sanitizeText = (value: unknown, limit: number): string | null =>
  typeof value === 'string' && value.trim() ? value.slice(0, limit) : null

const sanitizeTopics = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((topic): topic is string => typeof topic === 'string' && topic.length > 0 && topic.length <= 200).slice(0, 100)
    : []

const sanitizeStars = (value: unknown): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0

function toRepositoryEntry(
  group: RepositoryGroup,
  observations: RepositoryObservation[],
  unavailable: Record<string, string> | undefined,
): RepositoryEntry {
  const { id, names } = group
  const lowered = names.map(name => name.toLowerCase())
  const latest = observations
    .filter(({ record }) => id !== undefined ? record.id === id : lowered.includes(String(record.full_name).toLowerCase()))
    .sort((a, b) => compareText(b.capturedAt, a.capturedAt) || compareText(b.digest, a.digest))[0]
  const marked = unavailable?.[repositoryHash({ id, name: names[0] })]
  const base = { ...(id !== undefined ? { id } : {}), names }
  if (!latest || (marked !== undefined && marked >= latest.capturedAt)) return { ...base, unavailable: true }
  const { record } = latest
  return {
    ...base,
    fullName: String(record.full_name),
    description: sanitizeText(record.description, 5000),
    language: sanitizeText(record.language, 200),
    topics: sanitizeTopics(record.topics),
    stars: sanitizeStars(record.stargazers_count),
    collectedAt: latest.capturedAt,
    url: 'https://github.com/' + String(record.full_name),
  }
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

  repositoryObservations(): RepositoryObservation[] {
    return this.captures
      .filter(capture => /^\/repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(capture.identity) && publicRepositoryRecord(capture.record))
      .map(capture => ({ record: capture.record, capturedAt: capture.capturedAt, digest: capture.digest }))
  }

  repositories(events: TimelineEvent[]): RepositoryEntry[] {
    const observations = this.repositoryObservations()
    return groupRepositories(events)
      .map(group => toRepositoryEntry(group, observations, this.state?.repositories))
      .sort((a, b) => compareText(a.names[0].toLowerCase(), b.names[0].toLowerCase()) || (a.id ?? 0) - (b.id ?? 0))
  }
}
