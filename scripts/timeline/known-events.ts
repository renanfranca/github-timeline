import { createHash } from 'node:crypto'
import { compareText, logicalId, type EventType, type TimelineEvent } from '../../src/timeline/events'

type Repository = TimelineEvent['repository']
type SourceRef = TimelineEvent['sourceRefs'][number]
type Candidate = {
  repository: Repository
  type: EventType
  resourceKey?: string
  ref: SourceRef
  actorId?: number
  authorId?: number
  timestamp?: string
}

export function resourceKey(event: TimelineEvent): string | undefined {
  switch (event.type) {
    case 'pr_opened':
    case 'pr_merged':
    case 'issue_opened': return String(event.resource.number)
    case 'review':
    case 'review_comment':
    case 'issue_comment': return String(event.resource.id)
    case 'commit': return event.resource.sha.toLowerCase()
    default: return undefined
  }
}

const hash = (identity: string) => createHash('sha256').update(identity).digest('hex')
export const logicalHash = (id: string) => hash('logical:' + id)

function scopedHash(repository: Repository, type: EventType, ref: SourceRef): string {
  const repo = repository.id ?? repository.name.toLowerCase()
  const source = ref.source !== 'rest-search' && /^\d+$/.test(ref.id) ? 'official' : ref.source
  return hash(JSON.stringify([repo, type, source, ref.id]))
}

export function exclusionHashes(event: TimelineEvent): string[] {
  return [logicalHash(logicalId(event)), ...event.sourceRefs.map(ref => scopedHash(event.repository, event.type, ref))]
}

export function removalHashes(event: TimelineEvent): string[] {
  const nameOnly = { ...event, repository: { name: event.repository.name } }
  return [...new Set([...exclusionHashes(event), ...exclusionHashes(nameOnly)])]
}

export class KnownEvents {
  private readonly events = new Map<string, TimelineEvent>()

  constructor(events: TimelineEvent[] = [], private readonly exclusions: readonly string[] = []) { this.add(events) }

  suppressed = false
  readonly completedPushes = new Set<string>()

  repository(name: string): Repository | undefined {
    const matches = [...this.events.values()].filter(event => event.repository.name.toLowerCase() === name.toLowerCase())
    const ids = new Set(matches.map(event => event.repository.id))
    return ids.size === 1 ? matches[0]?.repository : undefined
  }

  excluded(candidate: Candidate): boolean {
    const { repository, type, resourceKey, ref } = candidate
    const id = resourceKey === undefined ? 'event:' + ref.id : 'repo:' + (repository.id ?? repository.name.toLowerCase()) + ':' + type + ':' + resourceKey
    const excluded = this.exclusions.includes(logicalHash(id)) || this.exclusions.includes(scopedHash(repository, type, ref))
    this.suppressed ||= excluded
    return excluded
  }

  add(events: TimelineEvent[]) {
    for (const event of events) this.events.set(logicalId(event), event)
  }

  find(candidate: Candidate): TimelineEvent | undefined {
    const { repository, type, ref, actorId, authorId, timestamp } = candidate
    const byName = [...this.events.values()].filter(event => event.repository.name.toLowerCase() === repository.name.toLowerCase())
    if (repository.id === undefined && new Set(byName.map(event => event.repository.id)).size !== 1) return
    const matches = [...this.events.values()].filter(event => {
      if (event.type !== type || (repository.id !== undefined ? event.repository.id !== repository.id : !byName.includes(event))) return false
      if (actorId !== undefined && event.actor.id !== actorId || authorId !== undefined && (event.author ?? event.actor).id !== authorId) return false
      const official = ref.source !== 'rest-search' && /^\d+$/.test(ref.id) &&
        event.sourceRefs.some(other => other.source !== 'rest-search' && other.id === ref.id)
      const stable = candidate.resourceKey !== undefined && candidate.resourceKey === resourceKey(event)
      if (!official && !stable) return false
      if (candidate.resourceKey !== undefined && candidate.resourceKey !== resourceKey(event)) return false
      if (repository.id === undefined && (!timestamp || Date.parse(timestamp) !== Date.parse(event.timestamp) || actorId === undefined && authorId === undefined)) return false
      return true
    })
    if (matches.length !== 1) return
    const event = matches[0]
    if (ref.source !== 'rest-search' && /^\d+$/.test(ref.id) &&
        [...this.events.values()].some(other => other.id !== event.id &&
          other.sourceRefs.some(existing => existing.source !== 'rest-search' && existing.id === ref.id))) return
    const sourceRefs = [...new Map([...event.sourceRefs, ref].map(item => [item.source + ':' + item.id, item])).values()]
      .sort((a, b) => compareText(a.source + ':' + a.id, b.source + ':' + b.id))
    return { ...event, sourceRefs }
  }
}
