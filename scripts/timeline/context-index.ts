import {
  detailKindOf,
  detailTextLimit,
  type Detail,
  type RepositoryEntry,
} from '../../src/timeline/dataset'
import { compareText, type TimelineEvent } from '../../src/timeline/events'

import type { StoredCapture } from './adapters/source-store'
import {
  resourceGroup,
  resourceRecord,
  writtenBySubject,
  type Found,
} from './context-records'
import { logicalHash } from './known-events'
import {
  repositoryCard,
  repositoryNames,
  type RepositoryObservation,
} from './repository-cards'
import {
  caseless,
  isPublicRepository,
  repositoryHash,
  type Repository,
} from './repository-identity'

type Evidence = Pick<StoredCapture, 'capturedAt' | 'digest'>
type FoundRecord = Evidence & { found: Found }
type Unavailable = Record<'unavailable' | 'repositories', Record<string, string>>

const repositoryPath = /^\/repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

function compareEvidence(first: Evidence, second: Evidence): number {
  return (
    compareText(first.capturedAt, second.capturedAt) ||
    compareText(first.digest, second.digest)
  )
}

function truncate(text: string): Pick<Detail, 'text' | 'truncated'> {
  const points = Array.from(text)
  if (points.length <= detailTextLimit) return { text }
  return { text: points.slice(0, detailTextLimit).join(''), truncated: true }
}

export class ContextIndex {
  private readonly groups = new Map<string | undefined, StoredCapture[]>()
  private readonly observations: (RepositoryObservation & Evidence)[]

  constructor(
    captures: StoredCapture[],
    private readonly state?: Unavailable,
  ) {
    for (const capture of captures) {
      const groups = new Set(capture.events.map(resourceGroup))
      for (const group of [...groups].filter((item) => item !== undefined)) {
        this.groups.set(group, [...(this.groups.get(group) ?? []), capture])
      }
    }
    this.observations = captures
      .filter(({ identity }) => repositoryPath.test(identity))
      .flatMap(({ record, capturedAt, digest }) =>
        isPublicRepository(record) ? { record, capturedAt, digest } : [],
      )
      .sort(compareEvidence)
  }

  private records(event: TimelineEvent): FoundRecord[] {
    const captures = this.groups.get(resourceGroup(event)) ?? []
    return captures.flatMap(({ record, capturedAt, digest }) => {
      const found = resourceRecord(event, record)
      return found ? { found, capturedAt, digest } : []
    })
  }

  // Gives the resource that still has to be consulted for the event's text.
  missingResource(event: TimelineEvent): string | undefined {
    const unavailable = this.state?.unavailable[logicalHash(event.id)] !== undefined
    return unavailable || this.records(event).length ? undefined : resourceGroup(event)
  }

  // The earliest captured record that satisfies authorship provides the frozen text.
  detail(event: TimelineEvent): Detail | undefined {
    const texts = this.records(event).flatMap(({ found, ...evidence }) =>
      found.text?.trim() && writtenBySubject(event, found)
        ? { ...evidence, text: found.text, place: found.place }
        : [],
    )
    const [first] = texts.sort(compareEvidence)
    if (!first) return undefined
    const { text, place, capturedAt } = first
    const kind = detailKindOf(event.type)
    return { id: event.id, kind, ...truncate(text), capturedAt, ...place }
  }

  latestObservation({ id, name }: Repository): RepositoryObservation | undefined {
    return this.observations.findLast(({ record }) =>
      id === undefined ? caseless(record.full_name) === caseless(name) : record.id === id,
    )
  }

  unavailableSince(repository: Repository): string | undefined {
    return this.state?.repositories[repositoryHash(repository)]
  }

  repositories(events: TimelineEvent[]): RepositoryEntry[] {
    return repositoryNames(events.map((event) => event.repository)).map((group) => {
      const repository = { id: group.id, name: group.names[0] }
      const observation = this.latestObservation(repository)
      const since = this.unavailableSince(repository) ?? ''
      const current = observation && since < observation.capturedAt
      return repositoryCard(group, current ? observation : undefined)
    })
  }
}
