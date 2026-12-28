import { createHash } from 'node:crypto'

import { Temporal } from '@js-temporal/polyfill'

import {
  actionIdentity,
  logicalId,
  officialIds,
  type ActionIdentity,
  type TimelineEvent,
} from '../../src/timeline/events'

type BridgeScope = 'provisional' | 'missing'

function hash(identity: string): string {
  return createHash('sha256').update(identity).digest('hex')
}

export function logicalHash(id: string): string {
  return hash('logical:' + id)
}

export function removedIdHash(id: string): string {
  return hash('removed:' + id)
}

function scopedHashes(identity: ActionIdentity): string[] {
  const { repository, type, sourceRefs } = identity
  const owner = repository.id ?? repository.name.toLowerCase()
  return sourceRefs.map((ref) => {
    const [official] = officialIds({ ...identity, sourceRefs: [ref] })
    const scope = official === undefined ? ref.source : 'official'
    return hash(JSON.stringify([owner, type, scope, ref.id]))
  })
}

export function exactHashes(identity: ActionIdentity, id: string): string[] {
  return [logicalHash(id), ...scopedHashes(identity)]
}

function instantOf(timestamp: unknown): string | undefined {
  const value = String(timestamp)
  return Number.isFinite(Date.parse(value))
    ? Temporal.Instant.from(value).toString()
    : undefined
}

function namedBridge(identity: ActionIdentity, scope: BridgeScope): string[] {
  const { repository, type, resourceKey } = identity
  const participant = type === 'commit' ? identity.authorId : identity.actorId
  if (resourceKey === undefined || participant === undefined) return []
  const instant = instantOf(identity.timestamp)
  if (instant === undefined) return []
  const name = repository.name.toLowerCase()
  return [hash(JSON.stringify([scope, name, type, resourceKey, instant, participant]))]
}

export function bridgeHashes(identity: ActionIdentity, scope: BridgeScope): string[] {
  const { type, resourceKey } = identity
  const official = officialIds(identity).map((id) =>
    hash(JSON.stringify([scope, 'official', type, id, resourceKey])),
  )
  return [...official, ...namedBridge(identity, scope)]
}

export function identityHashes(identity: ActionIdentity, id: string): string[] {
  const missing =
    identity.repository.id === undefined ? bridgeHashes(identity, 'missing') : []
  return [
    ...exactHashes(identity, id),
    ...bridgeHashes(identity, 'provisional'),
    ...missing,
  ]
}

export function exclusionHashes(event: TimelineEvent): string[] {
  return identityHashes(actionIdentity(event), logicalId(event))
}

export function removalHashes(event: TimelineEvent): string[] {
  const identity = actionIdentity(event)
  const scope = event.repository.id === undefined ? 'provisional' : 'missing'
  const hashes = [
    removedIdHash(event.id),
    ...exactHashes(identity, logicalId(event)),
    ...bridgeHashes(identity, scope),
  ]
  return [...new Set(hashes)]
}
