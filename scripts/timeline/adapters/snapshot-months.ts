import { join } from 'node:path'

import {
  monthFilename,
  monthlySchema,
  serialize,
  type Coverage,
} from '../../../src/timeline/dataset'
import type { TimelineEvent } from '../../../src/timeline/events'

import type { Snapshot, StorageManifest } from './snapshot-schema'
import { atomicWrite, digest } from './stored-files'

type StoredMonth = StorageManifest['months'][number]
type MonthStage = { previous: Snapshot; objectsPath: string }

function eventsOf(events: TimelineEvent[], month: string): TimelineEvent[] {
  return events.filter((event) => event.localDate.startsWith(month))
}

function stageMonth(
  { previous, objectsPath }: MonthStage,
  month: string,
  active: TimelineEvent[],
): Pick<StoredMonth, 'digest' | 'count'> {
  const events = eventsOf(active, month)
  const count = events.length
  const old = previous.manifest.months.find((entry) => entry.month === month)
  if (old && serialize(eventsOf(previous.events, month)) === serialize(events)) {
    return { digest: old.digest, count }
  }
  const bytes = serialize(monthlySchema.parse({ version: 1, month, events }))
  const hash = digest(bytes)
  atomicWrite(join(objectsPath, hash + '.json'), bytes)
  return { digest: hash, count }
}

// Writes the objects of the months that changed and gives their manifest entries.
export function stageMonths(
  stage: MonthStage,
  active: TimelineEvent[],
  coverages: Map<string, Coverage[]>,
): StoredMonth[] {
  const eventMonths = active.map((event) => event.localDate.slice(0, 7))
  const months = [...new Set([...coverages.keys(), ...eventMonths])].sort().reverse()
  return months.map((month) => ({
    month,
    filename: monthFilename(month),
    ...stageMonth(stage, month, active),
    coverage: coverages.get(month) ?? [],
  }))
}
