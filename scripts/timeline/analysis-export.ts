import { createHash } from 'node:crypto'
import type { TimelineEvent } from '../../src/timeline/events'
import { isSourceObject, parseSourceJson, type StoredCapture } from './adapters/source-store'
import type { Snapshot } from './adapters/snapshot-store'
import { exclusionHashes, logicalHash } from './known-events'

const hash = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

function groups(event: TimelineEvent): string[] {
  const repository = event.repository
  const scopes = [repository.id ?? repository.name.toLowerCase()]
  const resource = event.resource
  if ('number' in resource) return scopes.map(scope => hash([scope, 'number', resource.number]))
  if ('sha' in resource) return scopes.map(scope => hash([scope, 'sha', resource.sha.toLowerCase()]))
  return []
}

export function analysisHashes(event: TimelineEvent): string[] {
  return [...new Set([...groups(event), ...groups({ ...event, repository: { name: event.repository.name } }), hash(['repository', event.repository.name.toLowerCase()])])]
}

function rawAssociations(capture: StoredCapture): { repos: string[]; keys: string[] } {
  const scopes = new Set<string | number>()
  for (const event of capture.events) {
    scopes.add(event.repository.name.toLowerCase())
    if (event.repository.id) scopes.add(event.repository.id)
  }
  for (const value of [capture.record.repo, capture.record.repository]) {
    if (!isSourceObject(value)) continue
    const name = value.name ?? value.full_name
    if (typeof name === 'string') scopes.add(name.toLowerCase())
    if (typeof value.id === 'number') scopes.add(value.id)
  }
  const repositoryUrl = typeof capture.record.repository_url === 'string' ? capture.record.repository_url : capture.identity
  const path = /(?:https:\/\/api\.github\.com)?\/repos\/([\w.-]+\/[\w.-]+)/.exec(repositoryUrl)
  if (path) scopes.add(path[1].toLowerCase())
  const resourceScopes = [...scopes].some(scope => typeof scope === 'number') ? [...scopes].filter(scope => typeof scope === 'number') : [...scopes]
  const keys: string[] = []
  const visit = (value: unknown) => {
    if (Array.isArray(value)) { value.forEach(visit); return }
    if (!isSourceObject(value)) return
    for (const [key, item] of Object.entries(value)) {
      if (key === 'number' && typeof item === 'number') {
        for (const scope of resourceScopes) keys.push(hash([scope, 'number', item]))
      } else if (['sha', 'head', 'before'].includes(key) && typeof item === 'string' && /^[a-f0-9]{40,64}$/i.test(item)) {
        for (const scope of resourceScopes) keys.push(hash([scope, 'sha', item.toLowerCase()]))
      } else if (key === 'payload' && typeof item === 'string') {
        try { visit(parseSourceJson(item)) } catch { /* Invalid payload remains unresolved. */ }
      } else visit(item)
    }
  }
  visit(capture.record)
  return { repos: [...scopes].filter((scope): scope is string => typeof scope === 'string').map(scope => hash(['repository', scope])), keys }
}

export function exportEvidence(snapshot: Snapshot, period: { from: string; to: string }) {
  const { from, to } = period
  const exclusions = new Set(snapshot.manifest.collector.exclusions)
  const analysisExclusions = new Set(snapshot.manifest.analysisExclusions)
  const active = new Set(snapshot.events.map(event => event.id))
  const denied = new Set<string>()
  for (const capture of snapshot.sources) {
    const associations = rawAssociations(capture)
    const excluded = capture.suppressed || associations.keys.some(key => analysisExclusions.has(key)) || capture.events.some(event =>
      exclusionHashes(event).some(key => exclusions.has(key)) || groups(event).some(key => analysisExclusions.has(key)))
    // An unresolved payload may describe a removed action without a stable association.
    // Exclude ambiguous payloads when removals exist; raw objects stay in the acervo.
    const ambiguous = (!capture.events.length || capture.retryable) && exclusions.size &&
      (!associations.repos.length || !analysisExclusions.size || associations.repos.some(key => analysisExclusions.has(key)))
    if (excluded || ambiguous) denied.add(capture.digest)
  }
  const records = new Map<string, { digest: string; record: Record<string, unknown>; provenance: unknown[] }>()
  for (const { record, digest, events, ...metadata } of snapshot.sources) {
    if (denied.has(digest)) continue
    const selected = metadata.actionRange
      ? metadata.actionRange.from <= to && metadata.actionRange.to >= from
      : !metadata.dateUnknown && metadata.day >= from && metadata.day <= to
    if (!selected && !events.some(event => event.localDate >= from && event.localDate <= to)) continue
    const entry = records.get(digest) ?? { digest, record, provenance: [] }
    entry.provenance.push({ ...metadata, logicalIds: events.filter(event => active.has(event.id)).map(event => event.id) })
    records.set(digest, entry)
  }
  const events = snapshot.events.filter(event => event.localDate >= from && event.localDate <= to && !exclusionHashes(event).some(key => exclusions.has(key)))
  return {
    from, to, events,
    legacy: events.flatMap(event => {
      const status = snapshot.manifest.legacySources[logicalHash(event.id)]
      return status ? [{ id: event.id, status }] : []
    }),
    records: [...records.values()],
  }
}
