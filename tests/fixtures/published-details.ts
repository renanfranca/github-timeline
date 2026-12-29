import { existsSync } from 'node:fs'
import { join } from 'node:path'

import type { Capture } from '../../scripts/timeline/adapters/source-store'
import type { TimelineEvent } from '../../src/timeline/events'

import { contextStores, details } from './context-store'

const temporaryStore = contextStores()

// The public texts of November after storing the given records.
export function publishedDetails(
  events: TimelineEvent[],
  captures: Capture[],
): Record<string, unknown>[] {
  const { store, target } = temporaryStore()
  store.update({ events, captures })
  store.prepare(target)
  return existsSync(join(target, 'details')) ? details(target) : []
}
