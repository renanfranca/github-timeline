import { parsePeriod } from '../../src/timeline/calendar'

import { readArchive } from './adapters/gharchive'
import type { GitHubRest } from './adapters/github-rest'
import type { Snapshot, SnapshotStore, Update } from './adapters/snapshot-store'
import { ArchiveImport, firstArchiveDay } from './archive-import'
import type { DayRange } from './day-progress'
import { KnownEvents } from './known-events'
import { isSubjectAccount } from './subject-account'

export type ImportResult = {
  snapshot: Snapshot
  failed: boolean
  excluded: number
  accepted: number
}

function declaredRange(month: string | undefined): DayRange | undefined {
  if (!month) return undefined
  const { from, to } = parsePeriod(new URLSearchParams({ month }))
  if (from < firstArchiveDay) {
    throw new Error('Pre-2015 archive schema requires separate verification')
  }
  return { from, to }
}

async function verifyAccount(client: GitHubRest): Promise<void> {
  if (await isSubjectAccount(client)) return
  throw new Error('GitHub account identity mismatch')
}

function importUpdate(archive: ArchiveImport, declared: DayRange | undefined): Update {
  const { events, captures, failed } = archive
  return {
    events,
    captures,
    coverage: archive.coverage(),
    preserveExisting: true,
    successful: !failed || events.length > 0,
    settled: declared && !failed ? { gharchive: [declared] } : undefined,
  }
}

export async function importHistory(
  store: SnapshotStore,
  client: GitHubRest,
  file: string,
  declaredMonth?: string,
): Promise<ImportResult> {
  const declared = declaredRange(declaredMonth)
  const { records, invalid } = readArchive(file)
  const { events: stored, manifest } = store.recover()
  const known = new KnownEvents(stored, manifest.collector.exclusions)
  await verifyAccount(client)
  const archive = new ArchiveImport(client, known, declared, invalid)
  for (const record of records) await archive.process(record)
  const { events, failed, excluded } = archive
  const snapshot = store.update(importUpdate(archive, declared))
  const conflicting = snapshot.conflicts.length > 0
  return { snapshot, failed: failed || conflicting, excluded, accepted: events.length }
}
