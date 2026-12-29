import { createHash } from 'node:crypto'

import type { TimelineEvent } from '../../src/timeline/events'

import { parsedSourceJson } from './adapters/source-json'
import { isSourceObject, type StoredCapture } from './adapters/source-store'
import { caseless, repositoryKey, type Repository } from './repository-identity'

type Scope = string | number
type Resource = [kind: 'number' | 'sha', value: unknown]
type Associations = { repositories: string[]; resources: string[] }

const commitFields = new Set(['sha', 'head', 'before'])
const repositoryPath = /\/repos\/([\w.-]+\/[\w.-]+)/

function hash(parts: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

const repositoryNameHash = (name: string): string => hash(['repository', caseless(name)])

function scopeOf(repository: Repository): Scope {
  return repository.id ?? repositoryKey(repository)
}

function* resourceOf({ resource }: TimelineEvent): Generator<Resource> {
  if ('number' in resource) yield ['number', resource.number]
  if ('sha' in resource) yield ['sha', caseless(resource.sha)]
}

// Every action on the same issue, pull request or commit has the same key.
export function resourceHashes(event: TimelineEvent): string[] {
  const scope = scopeOf(event.repository)
  return [...resourceOf(event)].map((resource) => hash([scope, ...resource]))
}

export function analysisHashes(event: TimelineEvent): string[] {
  const { name } = event.repository
  const unnumbered = { ...event, repository: { name } }
  const resources = [...resourceHashes(event), ...resourceHashes(unnumbered)]
  return [...new Set([...resources, repositoryNameHash(name)])]
}

function* fieldResources(field: string, value: unknown): Generator<Resource> {
  if (field === 'number') yield ['number', value]
  if (typeof value !== 'string') return
  if (commitFields.has(field)) yield ['sha', caseless(value)]
  if (field === 'payload') yield* resourcesIn(parsedSourceJson(value))
}

function* resourcesIn(value: unknown): Generator<Resource> {
  if (Array.isArray(value)) {
    for (const item of value) yield* resourcesIn(item)
  }
  if (!isSourceObject(value)) return
  for (const [field, item] of Object.entries(value)) {
    yield* fieldResources(field, item)
    yield* resourcesIn(item)
  }
}

function consultedName({ record, identity }: StoredCapture): string | undefined {
  const { repository_url: url } = record
  return repositoryPath.exec(typeof url === 'string' ? url : identity)?.[1]
}

// What a record tells about the actions that it may describe, with the same keys
// that a removal leaves behind.
export function associationsOf(capture: StoredCapture): Associations {
  const { record, events } = capture
  const places = [
    ...events.map((event) => event.repository),
    record.repo,
    record.repository,
  ]
  const repositories = places.filter(isSourceObject)
  const names = [
    ...repositories.map(({ name, full_name }) => name ?? full_name),
    consultedName(capture),
  ].filter((name) => typeof name === 'string')
  const ids = repositories.map(({ id }) => id).filter((id) => typeof id === 'number')
  const scopes: Scope[] = ids.length ? ids : names.map(caseless)
  return {
    repositories: names.map(repositoryNameHash),
    resources: [...resourcesIn(record)].flatMap((resource) =>
      scopes.map((scope) => hash([scope, ...resource])),
    ),
  }
}
