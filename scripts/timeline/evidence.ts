import { createHash } from 'node:crypto'
import { localDate } from '../../src/timeline/calendar'
import { type Source, type TimelineEvent } from '../../src/timeline/events'
import { GitHubRest, object, type JsonObject } from './adapters/github-rest'
import { explicitlyPrivate } from './visibility'
import type { Capture } from './adapters/source-store'

export type Observation = { timestamp: string; events: TimelineEvent[]; suppressed: boolean; retryable?: boolean; gaps?: string[] }

export class Evidence {
  private readonly complements: { kind: 'detail' | 'comparison'; identity: string; record: JsonObject; capturedAt: string }[] = []
  optionalFailure = false

  constructor(private readonly client: GitHubRest, private readonly capturedAt = new Date().toISOString()) {}

  async detail(path: string): Promise<JsonObject> {
    try {
      const observation = await this.client.observeDetail(path, true)
      if (explicitlyPrivate(observation.record)) throw new Error('Complement is not public')
      this.complements.push({ kind: 'detail', identity: path, ...observation })
      return observation.record
    } catch (error) {
      this.optionalFailure = true
      throw error
    }
  }

  comparison(path: string, record: JsonObject, capturedAt: string): void {
    const url = new URL(path, 'https://api.github.com')
    const page = url.searchParams.get('page') ?? '1'
    this.complements.push({ kind: 'comparison', identity: url.pathname + '?page=' + (/^\d+$/.test(page) ? page : 'unknown'), record, capturedAt })
  }

  captures(source: Source, identity: string, record: unknown, observation: Observation): Capture[] {
    const { timestamp, events, suppressed, retryable = false, gaps = [] } = observation
    const common = { source, day: localDate(timestamp), capturedAt: this.capturedAt, events, ...(suppressed ? { suppressed: true } : {}), ...(retryable ? { retryable: true } : {}), ...(gaps.length ? { gaps: [...new Set(gaps)].sort() } : {}) }
    return [
      { ...common, kind: 'original', identity: identity.length <= 2048 ? identity : 'sha256:' + createHash('sha256').update(identity).digest('hex'), record: object(record) },
      ...this.complements.map(item => {
        const commit = item.identity.match(/\/commits\/([a-f0-9]{40,64})$/i)
        const associated = commit
          ? events.filter(event => event.type === 'commit' && event.resource.sha.toLowerCase() === commit[1].toLowerCase())
          : events
        return { ...common, ...item, events: associated }
      }),
    ]
  }
}
