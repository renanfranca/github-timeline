import { createHash } from 'node:crypto'
import { Temporal } from '@js-temporal/polyfill'
import { reconcile, resourceConflicts } from '../../src/timeline/reconcile'
import { compareText, logicalId, actionIdentity, sameAction, sameOfficial, participantsAgree, withRepositoryId, type ActionIdentity, type EventType, type TimelineEvent } from '../../src/timeline/events'

type Repository = TimelineEvent['repository']
type SourceRef = TimelineEvent['sourceRefs'][number]
type Candidate = {
  repository: Repository
  type: EventType
  resourceKey?: string
  resource?: Record<string, unknown>
  ref: SourceRef
  actorId?: number
  authorId?: number
  timestamp?: string
}

const hash = (identity: string) => createHash('sha256').update(identity).digest('hex')
export const logicalHash = (id: string) => hash('logical:' + id)

function scopedHash(repository: Repository, type: EventType, ref: SourceRef): string {
  const repo = repository.id ?? repository.name.toLowerCase()
  const source = ref.source !== 'rest-search' && /^\d+$/.test(ref.id) ? 'official' : ref.source
  return hash(JSON.stringify([repo, type, source, ref.id]))
}

export const removedIdHash = (id: string) => hash('removed:' + id)

function exactHashes(identity: ActionIdentity, id: string): string[] {
  return [logicalHash(id), ...identity.sourceRefs.map(ref => scopedHash(identity.repository, identity.type, ref))]
}

export function bridgeHashes(identity: ActionIdentity, scope: 'provisional' | 'missing'): string[] {
  const { repository, type, resourceKey, timestamp, actorId, authorId, sourceRefs } = identity
  const participant = type === 'commit' ? authorId : actorId
  const keys = sourceRefs.filter(ref => ref.source !== 'rest-search' && /^\d+$/.test(ref.id))
    .map(ref => hash(JSON.stringify([scope, 'official', type, ref.id, resourceKey])))
  if (resourceKey !== undefined && timestamp && Number.isFinite(Date.parse(timestamp)) && participant !== undefined) {
    keys.push(hash(JSON.stringify([scope, repository.name.toLowerCase(), type, resourceKey, Temporal.Instant.from(timestamp).toString(), participant])))
  }
  return keys
}

function identityHashes(identity: ActionIdentity, id: string): string[] {
  return [...exactHashes(identity, id), ...bridgeHashes(identity, 'provisional'),
    ...(identity.repository.id === undefined ? bridgeHashes(identity, 'missing') : [])]
}

export function exclusionHashes(event: TimelineEvent): string[] {
  return identityHashes(actionIdentity(event), logicalId(event))
}

export function removalHashes(event: TimelineEvent): string[] {
  const identity = actionIdentity(event)
  const exact = exactHashes(identity, logicalId(event))
  return [...new Set([removedIdHash(event.id), ...exact,
    ...bridgeHashes(identity, event.repository.id === undefined ? 'provisional' : 'missing')])]
}

export class KnownEvents {
  private readonly events = new Map<string, TimelineEvent>()

  constructor(events: TimelineEvent[] = [], private readonly exclusions: readonly string[] = []) {
    for (const event of events) this.events.set(logicalId(event), event)
  }

  suppressed = false
  readonly completedPushes = new Set<string>()

  repository(name: string): Repository | undefined {
    const matches = [...this.events.values()].filter(event => event.repository.name.toLowerCase() === name.toLowerCase())
    const ids = new Set(matches.flatMap(event => event.repository.id === undefined ? [] : [event.repository.id]))
    return ids.size <= 1 ? matches[0]?.repository : undefined
  }

  excluded(candidate: Candidate): boolean {
    const { repository, type, resourceKey, ref } = candidate
    const id = resourceKey === undefined ? 'event:' + ref.id : 'repo:' + (repository.id ?? repository.name.toLowerCase()) + ':' + type + ':' + resourceKey
    const identity = { ...candidate, sourceRefs: [ref] }
    // A newly observed numeric identity must reach the atomic snapshot update
    // before a provisional exclusion can become bound to that repository.
    const hashes = repository.id === undefined ? identityHashes(identity, id) : exactHashes(identity, id)
    const excluded = hashes.some(hash => this.exclusions.includes(hash))
    this.suppressed ||= excluded
    return excluded
  }

  add(events: TimelineEvent[]) {
    for (const event of events) {
      const identity = actionIdentity(event)
      const related = [...this.events.values()].filter(old => old.id === event.id ||
        sameOfficial(actionIdentity(old), identity) || sameAction(actionIdentity(old), identity))
      const result = reconcile(related, [event], true)
      if (result.conflicts.length) continue
      related.forEach(old => this.events.delete(old.id))
      result.events.forEach(accepted => this.events.set(accepted.id, accepted))
    }
  }

  find(candidate: Candidate): TimelineEvent | undefined {
    const { repository, ref } = candidate
    const identity = { ...candidate, sourceRefs: [ref] }
    const matches = [...this.events.values()].filter(event => {
      const accepted = actionIdentity(event)
      return participantsAgree(accepted, identity) && sameAction(accepted, identity) && !resourceConflicts(event, candidate)
    })
    if (matches.length !== 1) return
    const event = matches[0]
    if ([...this.events.values()].some(other => other.id !== event.id && sameOfficial(actionIdentity(other), identity))) return
    const sourceRefs = [...new Map([...event.sourceRefs, ref].map(item => [item.source + ':' + item.id, item])).values()]
      .sort((a, b) => compareText(a.source + ':' + a.id, b.source + ':' + b.id))
    if (event.repository.id !== repository.id) {
      const projected = { ...event, repository: { name: event.repository.name, id: repository.id }, sourceRefs: [ref] }
      return { ...projected, id: logicalId(projected) }
    }
    return { ...withRepositoryId(event, repository.id), sourceRefs }
  }
}
