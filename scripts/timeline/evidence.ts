import { createHash } from 'node:crypto'

import { localDate } from '../../src/timeline/calendar'
import type { Source, TimelineEvent } from '../../src/timeline/events'

import { type GitHubRest, object, type JsonObject } from './adapters/github-rest'
import type { Capture } from './adapters/source-store'
import { explicitlyPrivate } from './visibility'

export type Observation = {
  timestamp: string
  events: TimelineEvent[]
  suppressed: boolean
  retryable: boolean
  gaps: string[]
}

type Complement = {
  kind: 'detail' | 'comparison'
  identity: string
  record: JsonObject
  capturedAt: string
}

const longestIdentity = 2048

function storedIdentity(identity: string): string {
  if (identity.length <= longestIdentity) return identity
  return 'sha256:' + createHash('sha256').update(identity).digest('hex')
}

function describedEvents(
  complement: Complement,
  events: TimelineEvent[],
): TimelineEvent[] {
  const commit = complement.identity.match(/\/commits\/([a-f0-9]{40,64})/i)
  if (!commit) return events
  const sha = commit[1].toLowerCase()
  return events.filter(
    (event) => event.type === 'commit' && event.resource.sha.toLowerCase() === sha,
  )
}

function outcomeOf({
  suppressed,
  retryable,
  gaps,
}: Observation): Pick<Capture, 'suppressed' | 'retryable' | 'gaps'> {
  return {
    ...(suppressed ? { suppressed: true } : {}),
    ...(retryable ? { retryable: true } : {}),
    ...(gaps.length ? { gaps: [...new Set(gaps)].sort() } : {}),
  }
}

export class Evidence {
  private readonly complements: Complement[] = []
  optionalFailure = false

  constructor(
    private readonly client: GitHubRest,
    private readonly capturedAt = new Date().toISOString(),
  ) {}

  async detail(path: string): Promise<JsonObject> {
    try {
      const observation = await this.client.observeDetail(path, true)
      if (explicitlyPrivate(observation.record)) {
        throw new Error('Complement is not public')
      }
      this.complements.push({ kind: 'detail', identity: path, ...observation })
      return observation.record
    } catch (error) {
      this.optionalFailure = true
      throw error
    }
  }

  comparison(path: string, record: JsonObject, capturedAt: string): void {
    const url = new URL(path, 'https://api.github.com')
    const requested = url.searchParams.get('page') ?? '1'
    const page = /^\d+$/.test(requested) ? requested : 'unknown'
    const identity = url.pathname + '?page=' + page
    this.complements.push({ kind: 'comparison', identity, record, capturedAt })
  }

  captures(
    source: Source,
    identity: string,
    record: unknown,
    observation: Observation,
  ): Capture[] {
    const { timestamp, events } = observation
    const common = {
      source,
      day: localDate(timestamp),
      capturedAt: this.capturedAt,
      events,
      ...outcomeOf(observation),
    }
    const original = { identity: storedIdentity(identity), record: object(record) }
    return [
      { ...common, kind: 'original', ...original },
      ...this.complements.map((item) => ({
        ...common,
        ...item,
        events: describedEvents(item, events),
      })),
    ]
  }
}
