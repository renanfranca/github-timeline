import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { importHistory } from '../../scripts/timeline/import-history'
import { githubClient, type RecordedCall } from './github-routes'
import { profile, repo } from './public-activity'

export const archivedStar = (overrides: Record<string, unknown> = {}) => ({
  id: '100',
  type: 'WatchEvent',
  actor: { id: 6011616, login: 'renanfranca' },
  repo: { id: 42, name: 'example/project' },
  created_at: '2026-11-01T03:00:00Z',
  payload: { action: 'started' },
  ...overrides,
})

type ArchiveRun = {
  month?: string
  account?: Record<string, unknown>
  details?: Record<string, unknown>
}

// A new store and the archive files that it imports. Its client knows only the account and
// one public repository, besides the given details.
export function archiveProject(
  root: string,
  { account = profile, details = {} }: Omit<ArchiveRun, 'month'> = {},
) {
  const store = new SnapshotStore(join(root, 'data'))
  store.initialize()
  const known = { '/users/renanfranca': account, '/repos/example/project': repo }
  const calls: RecordedCall[] = []
  const file = join(root, 'events.ndjson')
  // Every import has its own client, as every command does.
  const importFile = (month?: string) => {
    const { client } = githubClient([details, known], {}, calls)
    return importHistory(store, client, file, month)
  }
  const importText = (text: string, month?: string) => {
    writeFileSync(file, text)
    return importFile(month)
  }
  const requests = () => calls.map(({ path }) => path)
  return { store, file, importFile, importText, requests }
}

// Prepares the import of the given NDJSON lines into a new store.
export function importLines(
  root: string,
  lines: string[],
  { month, ...options }: ArchiveRun = {},
) {
  const { store, file, importFile, requests } = archiveProject(root, options)
  writeFileSync(file, lines.join('\n') + '\n')
  return { store, requests, run: () => importFile(month) }
}

export const coverageOf = (snapshot: ReturnType<SnapshotStore['validate']>) =>
  snapshot.manifest.months[0]?.coverage[0]
