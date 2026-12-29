import { normalizeSearch, type NormalizedEvent } from '../../scripts/timeline/normalize'
import type { TimelineEvent } from '../../src/timeline/events'

import { routedClient } from './routed-client'
import { commitHit } from './sync-harness'

export const instant = '2026-12-19T12:00:00Z'
export const otherSha = 'ab'.repeat(20)

export const subjects = (result: NormalizedEvent): string[] =>
  result.events.map((event) => event.subject)

export async function publishedCommit(sha: string): Promise<TimelineEvent> {
  const { client } = routedClient()
  const event = await normalizeSearch(client, commitHit(sha, instant), 'commit')
  return event!
}
