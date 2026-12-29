import { KnownEvents } from '../../scripts/timeline/known-events'
import { normalizeEvent } from '../../scripts/timeline/normalize'
import type { NormalizedEvent } from '../../scripts/timeline/normalize'
import type { TimelineEvent } from '../../src/timeline/events'

import { completeRecords, type FeedRecord, type PublishedType } from './feed-records'
import { routedClient } from './routed-client'

export const publishedText = 'Published text'

export async function published(type: PublishedType): Promise<TimelineEvent> {
  const { client } = routedClient()
  const { events } = await normalizeEvent(client, completeRecords[type], 'rest-events')
  return { ...events[0], subject: publishedText }
}

export async function replayed(
  record: FeedRecord,
  known: KnownEvents,
): Promise<NormalizedEvent & { paths: string[] }> {
  const { client, paths } = routedClient()
  const result = await normalizeEvent(client, record, 'gharchive', { known })
  return { ...result, paths }
}

export function withPayload(
  type: PublishedType,
  payload: Record<string, unknown>,
): FeedRecord {
  const record = completeRecords[type]
  return { ...record, payload: { ...record.payload, ...payload } }
}
