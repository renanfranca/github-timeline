import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { importHistory } from '../../scripts/timeline/import-history'
import { profile, repo, json } from './public-activity'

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
  requests?: string[]
  details?: Record<string, unknown>
}

// Imports the given NDJSON lines into a new store whose archive client knows only the account and one public repository.
export function importLines(
  root: string,
  lines: string[],
  { month, account = profile, requests = [], details = {} }: ArchiveRun = {},
) {
  const store = new SnapshotStore(join(root, 'data'))
  store.initialize()
  const file = join(root, 'events.ndjson')
  writeFileSync(file, lines.join('\n') + '\n')
  const client = new GitHubRest({
    transport: async (input) => {
      const path = new URL(String(input)).pathname
      requests.push(path)
      if (path === '/users/renanfranca') return json(account)
      if (path === '/repos/example/project') return json(repo)
      if (details[path]) return json(details[path])
      return new Response(null, { status: 404 })
    },
  })
  return { store, run: () => importHistory(store, client, file, month) }
}

export const coverageOf = (snapshot: ReturnType<SnapshotStore['validate']>) =>
  snapshot.manifest.months[0]?.coverage[0]
