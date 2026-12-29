import type { RepositoryEntry } from '../../src/timeline/dataset'
import { compareText } from '../../src/timeline/events'

import {
  caseless,
  repositoryKey,
  type PublicRepository,
  type Repository,
} from './repository-identity'

export type RepositoryObservation = { record: PublicRepository; capturedAt: string }
export type RepositoryNames = { id?: number; names: string[] }
type NameGroup = { id?: number; names: Set<string> }

function shortText(value: unknown, limit: number): string | null {
  return typeof value === 'string' && value.trim() ? value.slice(0, limit) : null
}

function topicsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const isTopic = (topic: unknown): topic is string =>
    typeof topic === 'string' && topic.length > 0 && topic.length <= 200
  return value.filter(isTopic).slice(0, 100)
}

function starsOf(value: unknown): number {
  return Number.isSafeInteger(value) ? Math.max(0, Number(value)) : 0
}

export function repositoryCard(
  { id, names }: RepositoryNames,
  observation: RepositoryObservation | undefined,
): RepositoryEntry {
  const base = { id, names }
  if (!observation) return { ...base, unavailable: true }
  const { record, capturedAt } = observation
  return {
    ...base,
    fullName: record.full_name,
    description: shortText(record.description, 5000),
    language: shortText(record.language, 200),
    topics: topicsOf(record.topics),
    stars: starsOf(record.stargazers_count),
    collectedAt: capturedAt,
    url: record.html_url,
  }
}

function addName(
  groups: Map<string, NameGroup>,
  key: string,
  { id, name }: Repository,
): void {
  const group = groups.get(key) ?? { id, names: new Set() }
  groups.set(key, group)
  group.names.add(name)
}

// A name without a number belongs to the only numbered repository that ever had it.
export function repositoryNames(repositories: Repository[]): RepositoryNames[] {
  const numbered = new Map<string, NameGroup>()
  const unnumbered = new Map<string, NameGroup>()
  for (const repository of repositories.filter(({ id }) => id !== undefined)) {
    addName(numbered, repositoryKey(repository), repository)
  }
  for (const repository of repositories.filter(({ id }) => id === undefined)) {
    const key = repositoryKey(repository)
    const owners = [...numbered.values()].filter(({ names }) =>
      [...names].some((name) => caseless(name) === key),
    )
    if (owners.length === 1) owners[0].names.add(repository.name)
    else addName(unnumbered, key, repository)
  }
  return [...numbered.values(), ...unnumbered.values()]
    .map(({ id, names }) => ({ id, names: [...names].sort(compareText) }))
    .sort(compareNames)
}

function compareNames(first: RepositoryNames, second: RepositoryNames): number {
  return (
    compareText(caseless(first.names[0]), caseless(second.names[0])) ||
    (first.id ?? 0) - (second.id ?? 0)
  )
}
